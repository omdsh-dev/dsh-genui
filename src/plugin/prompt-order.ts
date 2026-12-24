/**
 * Prompt-section order shared by the GenUI sections and the optional native guidance.
 *
 * DSH allocated this slot as `getSectionOrder('STRUCTURED_OUTPUT')` (9900), between
 * `DELIVERABLE_FILE_REFERENCES` and `HARNESS_SOURCE`. DSH 0.4.0-alpha.1 retired the
 * structured-output tool and removed that key, so `getSectionOrder()` now returns
 * `undefined` there and registering a section with it fails activation.
 *
 * Keep the same numeric allocation instead of asking the host for a removed name;
 * the base host accepts a finite section order from plugins on every supported release.
 */
export const GENUI_PROMPT_ORDER = 9900
