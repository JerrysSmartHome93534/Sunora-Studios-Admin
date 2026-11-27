import type { AdminModule } from '../../modules.ts';
import { analyticsModule } from './analytics.ts';
import { contactsModule } from './contacts.ts';
import { emailModule } from './email.ts';
import { formsModule } from './forms.ts';
import { inboxModule } from './inbox.ts';
import { mediaModule } from './media.ts';

/** Audience modules in routing order. Each claims only its own /api/<base> prefix and passes everything else on. */
export const audienceModules: readonly AdminModule[] = [mediaModule, inboxModule, formsModule, contactsModule, analyticsModule, emailModule];

export type { AudienceEnv } from './env.ts';
export { pruneUnusedVersions } from './media.ts';
export { refreshAnalytics, analyticsReport } from './analytics.ts';
export { refreshVisits, rollupBeacon, notFoundSuggestions, visitorsReport } from './visits.ts';
export { sendEmail, type EmailMessage, type SendResult } from './email.ts';
export { validateSubmission, verifyTurnstile, fieldSpec, formSettings, type FormDef, type FieldSpec } from './forms.ts';
export { normalizeIdentity } from './contacts.ts';
