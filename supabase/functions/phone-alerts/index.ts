import { deliverWith } from "./deliver.ts";
import { handle } from "./handler.ts";

const needed = (name: string): string => {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`The secret ${name} is missing`);
  return value;
};

const publicKey = needed("VAPID_PUBLIC_KEY");
const settings = {
  supabaseUrl: needed("SUPABASE_URL"),
  vapidPublicKey: publicKey,
  deliver: deliverWith({
    publicKey,
    privateKey: needed("VAPID_PRIVATE_KEY"),
    subject: needed("VAPID_SUBJECT"),
  }),
};

Deno.serve((request) => handle(request, settings));
