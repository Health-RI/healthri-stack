import { Pipe, type PipeTransform } from '@angular/core';

/** The page text is English, so the list of boards is joined the English way. */
const BOARD_LIST_LOCALE = 'en';

const boardList = new Intl.ListFormat(BOARD_LIST_LOCALE, { style: 'long', type: 'disjunction' });

/** What follows the keys: the company's word for a Jira project. */
const BOARD_WORD = 'board';

/**
 * `{{ product.boards | boards }}`: where a product's tickets can go, in the company's words. The
 * company calls a Jira project a board, so the keys of its Jira projects read as `CAT board` or,
 * where the epic chosen decides between two, `IMG or IMPL board`. The server refuses an entry with
 * no Jira project, so the list always has at least one.
 */
@Pipe({ name: 'boards' })
export class BoardsPipe implements PipeTransform {
  transform(boards: readonly string[]): string {
    return `${boardList.format(boards)} ${BOARD_WORD}`;
  }
}
