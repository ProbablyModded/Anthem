/**
 * Where an approved CCLI report goes. Each adapter takes one service's report.
 *
 * - `manual` (the default, and the only route CCLI supports for software that is not a CCLI
 *   partner): Anthem prepares the list and an admin enters it at reporting.ccli.com, then marks
 *   it reported here.
 * - `ccli-api`: a placeholder for CCLI's partner API. CCLI's automatic reporting is only offered
 *   to partners it has accepted, and it publishes no reporting endpoints, so this adapter reports
 *   itself unavailable until a real client is registered with `registerCcliAdapter` once CCLI
 *   grants access and documentation (see CCLI_PARTNERSHIP.md).
 */
import type { CcliAdapterId, CcliReportContent, CcliReportingConfig } from '@anthem/shared';
import { CCLI_REPORTING_URL } from '@anthem/shared';

export interface CcliSubmission {
  reportId: string;
  serviceId: string;
  serviceDate: string;
  serviceTitle: string;
  content: CcliReportContent;
}

export interface CcliSubmitResult {
  ok: boolean;
  /** CCLI's receipt or reference, or a note for a manual report. */
  reference?: string;
  error?: string;
}

export interface CcliAdapterStatus {
  available: boolean;
  message: string;
}

export interface CcliReportingAdapter {
  id: CcliAdapterId;
  label: string;
  /** True when the adapter sends the report to CCLI itself; false when an admin enters it by hand. */
  sends: boolean;
  status(config: CcliReportingConfig): CcliAdapterStatus;
  submit(submission: CcliSubmission, config: CcliReportingConfig): Promise<CcliSubmitResult>;
}

export const manualAdapter: CcliReportingAdapter = {
  id: 'manual',
  label: 'Enter at reporting.ccli.com',
  sends: false,
  status: (config) =>
    config.licenseNumber
      ? { available: true, message: `Review each report, enter its songs at ${CCLI_REPORTING_URL}, then mark it reported.` }
      : { available: true, message: `Add your CCLI license number, then enter each report's songs at ${CCLI_REPORTING_URL}.` },
  submit: async () => ({ ok: true, reference: `Entered at ${CCLI_REPORTING_URL}` }),
};

/**
 * Placeholder for CCLI's partner API. A real client implements the same interface: it reads the
 * church's linked CCLI account (OAuth tokens, stored server-side) and the partner subscription key
 * from the environment, sends `submission.content.lines` (song number and counts per copy type,
 * for `submission.serviceDate`) and returns CCLI's reference.
 */
export const ccliApiPlaceholder: CcliReportingAdapter = {
  id: 'ccli-api',
  label: 'CCLI automatic reporting (partner API)',
  sends: true,
  status: () => ({
    available: false,
    message: 'Not available yet: CCLI only offers automatic reporting to software partners it has approved, and Anthem has not been granted access.',
  }),
  submit: async () => ({ ok: false, error: 'CCLI automatic reporting is not connected. Enter this report at reporting.ccli.com instead.' }),
};

const adapters = new Map<CcliAdapterId, CcliReportingAdapter>([
  [manualAdapter.id, manualAdapter],
  [ccliApiPlaceholder.id, ccliApiPlaceholder],
]);

/** Replaces an adapter, e.g. the real CCLI API client once access is granted (or a test double). */
export function registerCcliAdapter(adapter: CcliReportingAdapter): void {
  adapters.set(adapter.id, adapter);
}

export function ccliAdapter(id: CcliAdapterId): CcliReportingAdapter {
  return adapters.get(id) ?? manualAdapter;
}

export function ccliAdapters(): CcliReportingAdapter[] {
  return [...adapters.values()];
}
