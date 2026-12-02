import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Markdown } from './Markdown';

describe('Markdown', () => {
  it('renders bold, lists and tables without HTML injection', () => {
    const { container } = render(<Markdown text={'**Bold.** text <script>x</script>\n\n- one\n- two\n\n|A|B|\n|---|---|\n|1|2|'} />);
    expect(container.querySelector('strong')?.textContent).toBe('Bold.');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('td')?.textContent).toBe('1');
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>');
  });
});
