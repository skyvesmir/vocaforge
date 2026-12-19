import {application, response} from './transport.mjs';
import {createAuth} from './auth.mjs';
// Each edition has its own exact origin and HttpOnly cookies. Only the shared
// learning API sees both editions. No credentials are in static build artifacts.
export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/astra/')) return env.ASSETS.fetch(request);
    const origin = env.VF_APP_ORIGIN;
    if (origin !== url.origin || !origin.startsWith('https://') ||
        !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.VF_SUPABASE_URL)) return response(503,{error:'configuration'});
    try {
      const auth = createAuth({origin,url:env.VF_SUPABASE_URL,key:env.VF_PUBLISHABLE_KEY});
      return await application({origin,auth,secret:env.VF_EDGE_SECRET,endpoint:env.VF_SUPABASE_URL+'/functions/v1/learning'})(request);
    } catch { return response(503,{error:'unavailable'}); }
  }
};
