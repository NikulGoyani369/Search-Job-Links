import { useEffect, useRef, useState } from 'react';

export interface JobResult {
    id: string;
    title: string;
    company: string;
    location: string;
    url: string;
    source: 'Bundesagentur' | 'Arbeitnow' | 'Remotive';
    remote: boolean;
    postedAt?: number;
    tags?: string;
}

type Status = 'idle' | 'loading' | 'done' | 'error';

const MAX_RESULTS = 40;

// Cloudflare Worker that proxies the Bundesagentur Jobsuche API (adds the API key and CORS headers).
const BA_PROXY = 'https://jobs-proxy.kabuterlokhani.workers.dev';

// Arbeitnow has no search parameter, so load one page once and filter it in the browser.
let arbeitnowCache: JobResult[] | null = null;

const loadArbeitnow = async (signal: AbortSignal): Promise<JobResult[]> => {
    if (arbeitnowCache) return arbeitnowCache;
    const res = await fetch('https://www.arbeitnow.com/api/job-board-api', { signal });
    if (!res.ok) throw new Error(`Arbeitnow ${res.status}`);
    const data = await res.json();
    arbeitnowCache = (data.data || []).map((j: any): JobResult => ({
        id: `an-${j.slug}`,
        title: j.title,
        company: j.company_name,
        location: j.location || 'Germany',
        url: j.url,
        source: 'Arbeitnow',
        remote: !!j.remote,
        postedAt: j.created_at ? j.created_at * 1000 : undefined,
        tags: (j.tags || []).join(' '),
    }));
    return arbeitnowCache!;
};

const searchBundesagentur = async (term: string, signal: AbortSignal): Promise<JobResult[]> => {
    const res = await fetch(`${BA_PROXY}/?was=${encodeURIComponent(term)}&size=25`, { signal });
    if (!res.ok) throw new Error(`Bundesagentur ${res.status}`);
    const data = await res.json();
    return (data.ergebnisliste || []).map((j: any): JobResult => {
        const ref: string = j.referenznummer;
        const place = j.stellenlokationen?.[0]?.adresse;
        return {
            id: `ba-${ref}`,
            title: j.stellenangebotsTitel || j.hauptberuf,
            company: j.firma || 'Unknown employer',
            location: place?.ort || 'Germany',
            url: j.externeURL || `https://www.arbeitsagentur.de/jobsuche/jobdetail/${encodeURIComponent(ref)}`,
            source: 'Bundesagentur',
            remote: !!j.homeofficemoeglich,
            postedAt: Date.parse(j.aenderungsdatum || j.datumErsteVeroeffentlichung) || undefined,
        };
    });
};

const searchRemotive = async (term: string, signal: AbortSignal): Promise<JobResult[]> => {
    const res = await fetch(
        `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(term)}&limit=${MAX_RESULTS}`,
        { signal }
    );
    if (!res.ok) throw new Error(`Remotive ${res.status}`);
    const data = await res.json();
    return (data.jobs || []).map((j: any): JobResult => ({
        id: `rm-${j.id}`,
        title: j.title,
        company: j.company_name,
        location: j.candidate_required_location || 'Remote',
        url: j.url,
        source: 'Remotive',
        remote: true,
        postedAt: j.publication_date ? Date.parse(j.publication_date) : undefined,
    }));
};

/**
 * Live job search over Arbeitnow (Germany) and Remotive (remote).
 * Debounced; does nothing for terms shorter than 2 characters or when `enabled` is false.
 */
export const useJobSearch = (term: string, enabled: boolean) => {
    const [jobs, setJobs] = useState<JobResult[]>([]);
    const [status, setStatus] = useState<Status>('idle');
    const requestId = useRef(0);

    useEffect(() => {
        const q = term.trim().toLowerCase();
        if (!enabled || q.length < 2) {
            setJobs([]);
            setStatus('idle');
            return;
        }

        const controller = new AbortController();
        const id = ++requestId.current;
        const timer = setTimeout(async () => {
            setStatus('loading');
            const [ba, an, rm] = await Promise.allSettled([
                searchBundesagentur(q, controller.signal),
                loadArbeitnow(controller.signal),
                searchRemotive(q, controller.signal),
            ]);
            if (controller.signal.aborted || id !== requestId.current) return;

            const words = q.split(/\s+/);
            const german = an.status === 'fulfilled'
                ? an.value.filter((j) => {
                    const hay = `${j.title} ${j.company} ${j.location} ${j.tags || ''}`.toLowerCase();
                    return words.every((w) => hay.includes(w));
                })
                : [];
            const official = ba.status === 'fulfilled' ? ba.value : [];
            const remote = rm.status === 'fulfilled' ? rm.value : [];

            const merged = [...official, ...german, ...remote]
                .sort((a, b) => (b.postedAt || 0) - (a.postedAt || 0))
                .slice(0, MAX_RESULTS);

            setJobs(merged);
            setStatus([ba, an, rm].every((r) => r.status === 'rejected') ? 'error' : 'done');
        }, 500);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [term, enabled]);

    return { jobs, status };
};
