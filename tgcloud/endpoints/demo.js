import { EndpointError, kv } from 'sdk';
import { DemoError, runDemo } from '../lib/demo.js';

export default async function (input, ctx) {
  try {
    // Telegram authenticates the request. No user or staff identity from input.
    return await runDemo(kv, ctx?.initData?.user, input);
  } catch (error) {
    if (error instanceof DemoError) throw new EndpointError(error.message, { code: error.code });
    throw error;
  }
}
