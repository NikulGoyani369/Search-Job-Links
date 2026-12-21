// Cloudflare Worker: CORS proxy for the Bundesagentur Jobsuche API.
// Paste this into the Worker editor (Workers & Pages -> your worker -> Edit code).
// Usage from the site: GET https://<worker>.workers.dev/?was=developer&wo=Berlin&page=1&size=25

const API = 'https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs';
const API_KEY = 'jobboerse-jobsuche'; // public client id from the bundesAPI docs

// Only these origins may call the worker from a browser.
const ALLOWED_ORIGINS = [
    'https://nikulgoyani369.github.io',
    'http://localhost:5173',
];

// Only these query parameters are forwarded.
const ALLOWED_PARAMS = ['was', 'wo', 'page', 'size', 'umkreis'];

const corsHeaders = (origin) => ({
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
});

export default {
    async fetch(request) {
        const origin = request.headers.get('Origin') || '';
        const cors = corsHeaders(origin);

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: cors });
        }
        if (request.method !== 'GET') {
            return new Response('Method not allowed', { status: 405, headers: cors });
        }
        if (origin && !ALLOWED_ORIGINS.includes(origin)) {
            return new Response('Forbidden', { status: 403, headers: cors });
        }

        const incoming = new URL(request.url).searchParams;
        const target = new URL(API);
        for (const key of ALLOWED_PARAMS) {
            const value = incoming.get(key);
            if (value) target.searchParams.set(key, value.slice(0, 100));
        }
        if (!target.searchParams.has('size')) target.searchParams.set('size', '25');

        const upstream = await fetch(target.toString(), {
            headers: { 'X-API-Key': API_KEY },
            cf: { cacheTtl: 300, cacheEverything: true }, // cache identical searches for 5 minutes
        });

        return new Response(upstream.body, {
            status: upstream.status,
            headers: { ...cors, 'Content-Type': 'application/json' },
        });
    },
};
