import { Service } from '@angular/core';
import type { Alternate, Language, Site } from './content.model';
import { homePath } from './location.service';

export interface LanguageTarget {
  readonly code: Language;
  readonly label: string;
  readonly url: string;
  readonly current: boolean;
}

@Service()
export class LanguageSwitchService {
  /** Where each language's option should lead from the current page: the page's counterpart in
   * that language if it has one, otherwise that language's front page. */
  targets(
    languages: Site['languages'],
    alternates: readonly Alternate[],
    current: Language,
  ): LanguageTarget[] {
    return languages.map(({ code, label }) => ({
      code,
      label,
      url: alternates.find((alternate) => alternate.lang === code)?.url ?? homePath(code),
      current: code === current,
    }));
  }
}
