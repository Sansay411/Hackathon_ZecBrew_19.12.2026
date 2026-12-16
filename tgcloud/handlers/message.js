import { api } from 'sdk';
import { welcome } from '../lib/welcome.js';

export default async function (message) {
  await welcome(api, message);
}
