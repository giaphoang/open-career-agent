import { isFictionalSampleProfile, validateProfile, type Profile } from './engine';

/** Generated at build time from public GitHub data and the committed sanitized resume. */
export interface LiveContext {
  updatedAt?: string;
  evidence?: Profile['evidence'];
  faq?: Profile['faq'];
  context?: NonNullable<Profile['context']>;
}

/**
 * Append refreshed facts, FAQs and evidence to a real public profile. The
 * fictional template sample is deliberately left untouched so its tests and
 * demo content never mix with the site owner's live data.
 */
export function mergeLiveContext(profile: Profile, live: LiveContext, options: { strict?: boolean } = {}): Profile {
  if (isFictionalSampleProfile(profile.candidate)) return profile;
  const evidence = [...profile.evidence];
  const evidenceIds = new Set(evidence.map(item => item.id));
  for (const item of live.evidence ?? []) {
    if (evidenceIds.has(item.id)) continue;
    evidence.push(item);
    evidenceIds.add(item.id);
  }
  const faq = [...profile.faq, ...(live.faq ?? [])];
  const context = [...(profile.context ?? []), ...(live.context ?? [])];
  try {
    return validateProfile({
      candidate: profile.candidate,
      skills: profile.skills,
      projects: profile.projects,
      timeline: profile.timeline,
      ...(context.length ? { context } : {}),
      evidence,
      faq,
    });
  } catch (error) {
    if (options.strict) throw error;
    console.error('Live context was rejected; showing only the committed profile.', error);
    return profile;
  }
}
