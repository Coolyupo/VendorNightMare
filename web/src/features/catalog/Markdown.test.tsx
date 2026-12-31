// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Markdown } from './Markdown';
import { MAX_README_BYTES, truncateUtf8Bytes } from './resources';

afterEach(() => {
  cleanup();
});

describe('Markdown safe renderer', () => {
  it('renders headings with anchors, paragraphs, lists, tables, code blocks, emphasis, and safe links', () => {
    const doc = [
      '# Demo Chart',
      '',
      'A **bold** and *italic* chart with `inline [not-a-link](https://ignored.example)`.',
      '',
      '## Usage',
      '',
      '- First item',
      '- Second item',
      '',
      '1. Step one',
      '2. Step two',
      '',
      '| Key | Default |',
      '| --- | --- |',
      '| replicas | `1` |',
      '',
      '```yaml',
      'replicas: 2',
      '```',
      '',
      '[Docs](https://example.com/docs) and [Jump](#usage).',
    ].join('\n');

    const { container } = render(<Markdown content={doc} />);

    const title = screen.getByRole('heading', { name: 'Demo Chart' });
    expect(title.id).toBe('demo-chart');
    const usage = screen.getByRole('heading', { name: 'Usage' });
    expect(usage.id).toBe('usage');

    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(container.querySelector('em')?.textContent).toBe('italic');
    // Inline code must not turn bracket syntax into a link
    expect(screen.queryByRole('link', { name: 'not-a-link' })).toBeNull();
    expect(container.querySelector('pre code')?.textContent).toBe('replicas: 2');

    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Key' })).toBeTruthy();

    const extLink = screen.getByRole('link', { name: 'Docs' });
    expect(extLink.getAttribute('href')).toBe('https://example.com/docs');
    expect(extLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(extLink.getAttribute('target')).toBe('_blank');

    const anchorLink = screen.getByRole('link', { name: 'Jump' });
    expect(anchorLink.getAttribute('href')).toBe('#usage');
  });

  it('escapes raw HTML/scripts, blocks unsafe link schemes, and never renders img or iframe tags', () => {
    const hostile = [
      '<script>window.__xss = 1;</script>',
      '<img src="https://evil.example/pixel.png" onerror="window.__xss = 2">',
      '<iframe src="https://evil.example/frame"></iframe>',
      '',
      '[Bad JS](javascript:alert(1))',
      '[Bad Data](data:text/html,<script>alert(1)</script>)',
      '[Bad Proto](//evil.example/x)',
      '[Bad FTP](ftp://example.com/file)',
      '![Logo](https://evil.example/logo.png)',
    ].join('\n');

    const { container } = render(<Markdown content={hostile} />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect((window as any).__xss).toBeUndefined();

    // Unsafe links render as plain text, never clickable <a>
    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(screen.getByText('Bad JS')).toBeTruthy();
    expect(screen.getByText('Bad Data')).toBeTruthy();
    expect(screen.getByText('Bad Proto')).toBeTruthy();
    expect(screen.getByText('Bad FTP')).toBeTruthy();
    // Nested parentheses in blocked javascript:alert(1) do not leave stray ")"
    expect(container.textContent).not.toContain('Bad JS)');
  });

  it('preserves balanced parentheses in safe https links and does not bold intraword double underscores', () => {
    const { container } = render(
      <Markdown content="See [K8s](https://en.wikipedia.org/wiki/Kubernetes_(software)) and foo.__bar + baz.__qux." />,
    );
    const link = screen.getByRole('link', { name: 'K8s' });
    expect(link.getAttribute('href')).toBe('https://en.wikipedia.org/wiki/Kubernetes_(software)');
    expect(container.querySelector('strong')).toBeNull();
  });

  it('truncates oversized UTF-8 strings safely without splitting multi-byte characters', () => {
    const chunk = '測試資料-'; // 13 UTF-8 bytes
    const big = chunk.repeat(12_000); // > 150 KiB
    const res = truncateUtf8Bytes(big, MAX_README_BYTES);
    expect(res.truncated).toBe(true);
    expect(new TextEncoder().encode(res.text).byteLength).toBeLessThanOrEqual(MAX_README_BYTES);
    expect(res.text.includes('\uFFFD')).toBe(false);
  });
});
