import 'dotenv/config';
import { app } from './app';

const PORT = process.env.WEB_PORT ? parseInt(process.env.WEB_PORT) : 3000;

app.listen(PORT, () => {
  console.log(`Web server listening on port ${PORT}`);
});
