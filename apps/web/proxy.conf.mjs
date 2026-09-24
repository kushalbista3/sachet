// Dev proxy for /api. The API port follows the same PORT variable the API reads
// (apps/api/src/config/env.ts), default 3000: `PORT=3099 npm run dev:web`.
const port = process.env.PORT || '3000';

export default {
  '/api': { target: `http://localhost:${port}`, secure: false },
};
