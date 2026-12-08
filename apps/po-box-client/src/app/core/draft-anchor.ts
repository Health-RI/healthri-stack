/**
 * The element id of a draft's card. The drafts overview and the "what changed" links under a
 * reply both jump to a card by it, so it is spelled out once.
 */
export function draftCardId(draftId: string): string {
  return `pob-draft-${draftId}`;
}

/**
 * The element id of the drafts column. A jump to a draft whose card is not on the page (the
 * templates are still loading, or failed to) lands here, where the column says why.
 */
export const DRAFTS_SECTION_ID = 'pob-drafts';
