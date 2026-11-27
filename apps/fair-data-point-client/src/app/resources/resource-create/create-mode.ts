/** The query parameter that says which way of making a resource the page shows. */
export const CREATE_MODE_PARAM = 'mode';

/** The two ways of making a resource on `/resources/create`. */
export const CreateMode = { form: 'form', import: 'import' } as const;
export type CreateMode = (typeof CreateMode)[keyof typeof CreateMode];

/** The router's name for a navigation the browser's back or forward button caused. */
export const POP_STATE_TRIGGER = 'popstate';

/**
 * The key of the navigation state that says the import already holds what the person brought from
 * the form, so arriving at the import must keep it instead of starting over.
 */
export const IMPORT_HANDOVER_STATE = 'importHandover';

/** Whether a navigation's state says the import was handed what the person brought from the form. */
export function isImportHandover(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    Reflect.get(state, IMPORT_HANDOVER_STATE) === true
  );
}
