/**
 * The element id of a draft's card. The drafts overview and the "what changed" links under a
 * reply both jump to a card by it, so it is spelled out once.
 */
export function draftCardId(draftId: string): string {
  return `pob-draft-${draftId}`;
}
