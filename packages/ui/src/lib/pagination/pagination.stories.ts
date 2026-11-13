import type { Meta, StoryObj } from '@storybook/angular';
import { Pagination, type PaginationLabels } from './pagination';

const LABELS: PaginationLabels = { previous: 'Previous', next: 'Next', page: 'Page' };

const meta: Meta<Pagination> = {
  title: 'Pagination',
  component: Pagination,
  args: { ariaLabel: 'Pages of resources', labels: LABELS, page: 1, pageSize: 25, total: 508 },
};
export default meta;

type Story = StoryObj<Pagination>;

export const Playground: Story = {};

/** The start, the middle and the end of a long list, and a short list, next to each other. */
export const AllPositions: Story = {
  render: () => ({
    props: { labels: LABELS },
    moduleMetadata: { imports: [Pagination] },
    template: `
      <div style="display: flex; flex-direction: column; gap: 1.5rem">
        <ui-pagination ariaLabel="First page" [labels]="labels" [page]="1" [pageSize]="25" [total]="508" />
        <ui-pagination ariaLabel="Middle page" [labels]="labels" [page]="10" [pageSize]="25" [total]="508" />
        <ui-pagination ariaLabel="Last page" [labels]="labels" [page]="21" [pageSize]="25" [total]="508" />
        <ui-pagination ariaLabel="Few pages" [labels]="labels" [page]="2" [pageSize]="25" [total]="75" />
      </div>
    `,
  }),
};

/** One page holds everything, so nothing is drawn. */
export const SinglePage: Story = { args: { total: 12 } };
