// Dev proxy for /api. Set API_PORT to the port the API listens on (its PORT variable),
// default 3000: `API_PORT=3099 npm run dev:web`.
// Not PORT: the Angular dev server reads PORT for its OWN port and would override --port.
const port = process.env.API_PORT || '3000';

export default {
  '/api': { target: `http://localhost:${port}`, secure: false },
};
