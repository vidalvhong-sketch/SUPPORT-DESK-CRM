import express from 'express';

const LABELS = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Excellent'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

function page(brand, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(brand.company_name)}: how did we do?</title><link rel="stylesheet" href="/css/csat.css"></head>
<body><main class="csat">${brand.has_logo ? '<img class="logo" src="/api/branding/logo" alt="">' : ''}<h1>${esc(brand.company_name)}</h1>${body}</main></body></html>`;
}

// Public pages customers reach from the survey email. Opening a link only pre-selects a rating;
// the rating is saved when the customer presses Submit (mail scanners open every link).
export function csatRoutes({ pool }) {
  const r = express.Router();
  r.use(express.urlencoded({ extended: false, limit: '20kb' }));

  async function load(token) {
    if (!TOKEN.test(token || '')) return null;
    const { rows } = await pool.query(`select s.id, s.rating, s.comment, s.status, b.company_name, b.logo is not null has_logo
      from csat_surveys s join branding b on b.client_id=s.client_id where s.token=$1`, [token]);
    return rows[0] || null;
  }

  const form = (s, token, pick) => page(s, `<p>How would you rate the help you received?</p>
<form method="post" action="/csat/${esc(token)}"><fieldset class="stars">${[5, 4, 3, 2, 1].map((n) => `<label><input type="radio" name="rating" value="${n}"${n === pick ? ' checked' : ''} required> ${n} · ${LABELS[n]}</label>`).join('')}</fieldset>
<label class="comment">Anything you'd like to add? (optional)<textarea name="comment" maxlength="1000" rows="4">${esc(s.comment || '')}</textarea></label>
<button type="submit">Submit</button></form>`);

  r.get('/:token', async (req, res) => {
    const s = await load(req.params.token);
    if (!s) return res.status(404).send('This survey link is not valid.');
    const pick = Number(req.query.r) || s.rating || 0;
    res.type('html').send(form(s, req.params.token, pick));
  });

  r.post('/:token', async (req, res) => {
    const s = await load(req.params.token);
    if (!s) return res.status(404).send('This survey link is not valid.');
    const rating = Number(req.body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).type('html').send(form(s, req.params.token, 0));
    const comment = String(req.body?.comment || '').trim().slice(0, 1000) || null;
    await pool.query("update csat_surveys set rating=$2, comment=$3, status='answered', answered_at=now() where id=$1", [s.id, rating, comment]);
    res.type('html').send(page(s, `<p class="thanks">Thank you for your feedback!</p><p>You rated us ${rating} · ${LABELS[rating]}.</p>`));
  });
  return r;
}
