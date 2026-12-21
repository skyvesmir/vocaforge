import {activeSession, application, response} from './transport.mjs';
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
      const edge = {secret:env.VF_EDGE_SECRET, endpoint:env.VF_SUPABASE_URL+'/functions/v1/learning'};
      // For SQL transactions use the database region configured by the operator.
      // Never forward a region selected by a browser or retry a write elsewhere.
      if (env.VF_EDGE_REGION) {
        const region = env.VF_EDGE_REGION;
        if (!/^[a-z]{2}-[a-z]+-[1-9]$/.test(region)) return response(503,{error:'configuration'});
        edge.send = request => {
          request.headers.set('x-region', region);
          return fetch(request);
        };
      }
      const auth = createAuth({origin,url:env.VF_SUPABASE_URL,key:env.VF_PUBLISHABLE_KEY,
        active:(uid,session)=>activeSession(edge,uid,session)});
      return await application({origin,auth,...edge})(request);
    } catch { return response(503,{error:'unavailable'}); }
  }
};
