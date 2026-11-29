import { fetchGmail } from './gmail.js';
import { fetchImap, testImap } from './imap.js';

export function realMail(google) {
  return {
    testImap: (cfg) => testImap(cfg),
    fetch: (inbox) => (inbox.provider === 'google'
      ? fetchGmail(inbox, { getAccessToken: (i) => google.accessToken(i) })
      : fetchImap(inbox)),
  };
}
