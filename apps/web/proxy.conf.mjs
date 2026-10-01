// Dev proxy for /api. Set API_PORT to the port the API listens on (its PORT variable),
// default 3000: `API_PORT=3099 npm run dev:web`.
// Not PORT: the Angular dev server reads PORT for its OWN port and would override --port.
import http from 'node:http';

const port = process.env.API_PORT || '3000';

export default {
  // A fresh connection per proxied request. With kept-alive connections a request that arrives
  // just as the API closes an idle one (after 5 s) gets no answer at all, and the page waits for
  // ever (seen on 2 Oct 2026: 2 of 24 requests at idle gaps around 5 s).
  '/api': { target: `http://localhost:${port}`, secure: false, agent: new http.Agent({ keepAlive: false }) },
};
