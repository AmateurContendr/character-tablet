import { type ClipboardEvent, type FormEvent, useDeferredValue, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Book, BookChapter, BookHit, BookRow } from '@/api/types';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ErrorText, FileButton, Loading, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';
import { packContents } from '@/ui/components/PackChecklist';
import { download, FILE_TYPES } from '@/ui/components/tabletFiles';

const ACCEPT = '.pdf,.html,.htm,.md,.markdown,.txt';

/** A whole new book. A book pack you already have is replaced only after a yes. */
async function newBook(file: File): Promise<Book | undefined> {
  const send = (replace: boolean) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('replace', String(replace));
    return api<Book>('/api/books/upload', { method: 'POST', body: fd });
  };
  try {
    return await send(false);
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 409) throw e;
    if (!window.confirm('You already have this book. Replace it with this file? Chapters you added or edited in the app will be lost.')) return undefined;
    return send(true);
  }
}

function addFile(file: File, bookId: number) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('book_id', String(bookId));
  return api<Book>('/api/books/upload', { method: 'POST', body: fd });
}

/** Library › My books: the books this account has put in, and two ways to add one (a file, or pasted text). */
export function MyBooks() {
  const q = useQuery<BookRow[]>('/api/books');
  const nav = useNavigate();
  const save = useMutation();
  const [title, setTitle] = useState('');
  const id = useId();
  const open = (b: Book | undefined) => { if (b) nav(`/compendium/books/${b.id}`); };
  const create = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim()) void save.run(() => post<Book>('/api/books', { title })).then(open);
  };
  return (
    <>
      <Section title={`My books${q.data ? ` (${q.data.length})` : ''}`}>
        <p className="mb-3 text-sm text-ink-soft">
          Books you own, to read and search here. Only you can open them: your DM, players and friends never see them, even in a shared campaign.
        </p>
        <ErrorText>{q.error}</ErrorText>
        {!q.data ? !q.error && <Loading /> : !q.data.length ? <p className="text-ink-soft">No books yet.</p> : (
          <ul className="divide-y divide-rule" aria-label="My books">
            {q.data.map((b) => (
              <li key={b.id}>
                <Link to={`/compendium/books/${b.id}`} className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 py-2">
                  <strong className="min-w-0 break-words">{b.title}</strong>
                  <span className="text-sm text-ink-soft">{b.chapter_count} {b.chapter_count === 1 ? 'chapter' : 'chapters'}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Add a book">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <h3 className="font-semibold">From a file</h3>
            <p className="mb-2 text-sm text-ink-soft">A book pack ({FILE_TYPES.book}) brings the text and its Library entries. A PDF, saved web page, Markdown or text file brings the text, without pictures.</p>
            <FileButton label="Upload a book" accept={`${FILE_TYPES.book},${ACCEPT}`} className="btn btn-primary" disabled={save.busy}
              onFile={(f) => save.run(() => newBook(f)).then(open)}>
              <Icon name="upload" size={18} /> {save.busy ? 'Reading the file…' : 'Upload a book'}
            </FileButton>
          </div>
          <form onSubmit={create}>
            <h3 className="font-semibold">By pasting</h3>
            <p className="mb-2 text-sm text-ink-soft">Name the book, then paste it in a chapter at a time.</p>
            <label className="label" htmlFor={id}>Book title</label>
            <div className="mt-1 flex gap-2">
              <input id={id} className="field" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
              <button className="btn shrink-0" disabled={save.busy || !title.trim()}>Create</button>
            </div>
          </form>
        </div>
        <ErrorText>{save.error}</ErrorText>
      </Section>
    </>
  );
}

/** A text box that keeps headings, lists and tables when rich text (copied from a page or document) is pasted in. */
function RichPaste({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const [error, setError] = useState('');
  const latest = useRef(value);
  useEffect(() => { latest.current = value; }, [value]);
  async function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const html = e.clipboardData.getData('text/html');
    if (!html) return; // plain text pastes as usual
    e.preventDefault();
    const plain = e.clipboardData.getData('text/plain');
    const { selectionStart: from, selectionEnd: to } = e.currentTarget;
    const before = latest.current;
    let text = plain;
    setError('');
    try {
      text = (await post<{ text: string }>('/api/books/from-html', { html })).text || plain;
    } catch {
      setError('The headings and tables couldn’t be read, so this was pasted as plain text.');
    }
    // If the box changed while the server was reading, add to the end rather than overwrite what was typed.
    const now = latest.current;
    onChange(now === before ? before.slice(0, from) + text + before.slice(to) : `${now}\n\n${text}`);
  }
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <textarea id={id} className="field mt-1" rows={12} value={value} onChange={(e) => onChange(e.target.value)} onPaste={(e) => void paste(e)} />
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** Add pasted text, or edit one chapter. */
function ChapterSheet({ bookId, chapter, onClose, onSaved }: {
  bookId: number; chapter: BookChapter | null; onClose: () => void; onSaved: (b: Book) => void;
}) {
  const [title, setTitle] = useState(chapter?.title ?? '');
  const [body, setBody] = useState(chapter?.body ?? '');
  const save = useMutation();
  const id = useId();
  const dirty = title !== (chapter?.title ?? '') || body !== (chapter?.body ?? '');
  const close = () => { if (!dirty || window.confirm('Close without saving?')) onClose(); };
  const submit = () => save.run(() => chapter
    ? patch<Book>(`/api/books/${bookId}/chapters/${chapter.id}`, { title, body })
    : post<Book>(`/api/books/${bookId}/chapters`, { title, body })).then((b) => { if (b) onSaved(b); });
  return (
    <BottomSheet open wide title={chapter ? 'Edit chapter' : 'Paste text'} onClose={close}
      footer={<button className="btn btn-primary" disabled={save.busy || !body.trim() || (!!chapter && !title.trim())} onClick={() => void submit()}>Save</button>}>
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor={id}>Chapter title</label>
          <input id={id} className="field mt-1" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          {!chapter && <p className="mt-1 text-sm text-ink-soft">Leave this empty to split the text into chapters at its biggest headings.</p>}
        </div>
        <RichPaste label="Text" value={body} onChange={setBody} />
        <ErrorText>{save.error}</ErrorText>
      </div>
    </BottomSheet>
  );
}

function Contents({ book, current, onPick }: { book: Book; current: number | undefined; onPick: (id: number) => void }) {
  return (
    <ol className="divide-y divide-rule">
      {book.chapters.map((c) => (
        <li key={c.id}>
          <button type="button" aria-current={c.id === current ? 'page' : undefined} onClick={() => onPick(c.id)}
            className={`min-h-[44px] w-full break-words px-2 py-2 text-left ${c.id === current ? 'font-bold text-accent' : 'hover:bg-paper-2'}`}>
            {c.title}
          </button>
        </li>
      ))}
    </ol>
  );
}

const flat = (s: string) => s.replace(/\s+/g, ' ').toLowerCase();

/** Bring the nth place that says `find` into view and mark its paragraph or table row. */
function showMatch(root: HTMLElement, find: string, nth: number) {
  const want = flat(find);
  let seen = 0;
  for (const el of root.querySelectorAll<HTMLElement>('p, li, blockquote, h4, tr')) {
    seen += flat(el.tagName === 'TR' ? [...el.children].map((c) => c.textContent).join(' ') : el.textContent ?? '').split(want).length - 1;
    if (seen > nth) {
      el.classList.add('bg-paper-2', 'outline-2', 'outline-accent');
      el.scrollIntoView({ block: 'center' });
      return;
    }
  }
}

/** One book: its contents, a search, and the chapter being read (?ch=, plus ?find= and ?n= from a search result). */
export default function BookPage() {
  const { bid } = useParams();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const book = useQuery<Book>(`/api/books/${bid}`);
  const wanted = Number(params.get('ch'));
  const at = Math.max(0, book.data?.chapters.findIndex((c) => c.id === wanted) ?? 0);
  const current = book.data?.chapters[at];
  const chapter = useQuery<BookChapter>(current ? `/api/books/${bid}/chapters/${current.id}` : null);
  const shown = chapter.data && chapter.data.id === current?.id ? chapter.data : null;
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query.trim());
  const hits = useQuery<{ results: BookHit[]; more: boolean }>(q.length > 1 ? `/api/books/${bid}/search?q=${encodeURIComponent(q)}` : null);
  const [sheet, setSheet] = useState<'contents' | 'paste' | 'edit' | 'manage' | null>(null);
  const save = useMutation();
  const text = useRef<HTMLDivElement>(null);
  const searchId = useId();
  const find = params.get('find') ?? '';
  const nth = Number(params.get('n')) || 0;
  const shownId = shown?.id;
  useEffect(() => {
    if (shownId && find && text.current) showMatch(text.current, find, nth);
  }, [shownId, find, nth]);

  if (book.error && !book.data) return <div className="space-y-4"><ErrorText>{book.error}</ErrorText><Link className="btn" to="/compendium/books">Back to My books</Link></div>;
  if (!book.data) return <Loading />;
  const b = book.data;
  const go = (id: number, match = '', n = 0) => {
    setSheet(null);
    setQuery('');
    setParams(match ? { ch: String(id), find: match, n: String(n) } : { ch: String(id) });
    if (!match) window.scrollTo({ top: 0 });
  };
  const url = `/api/books/${b.id}`;
  const results = hits.data?.results ?? [];
  const step = (d: number) => {
    const c = b.chapters[at + d];
    return c ? <button className="btn min-w-0 max-w-[48%]" onClick={() => go(c.id)}>{d < 0 && <span aria-hidden>‹</span>}<span className="truncate">{c.title}</span>{d > 0 && <span aria-hidden>›</span>}</button> : <span />;
  };
  function rename() {
    const title = window.prompt('Book title', b.title)?.trim();
    if (title) void save.run(() => patch(url, { title }));
  }
  function removeBook() {
    if (window.confirm(`Delete ${b.title}? Its text can’t be brought back unless you have a copy.`)) {
      void save.run(() => del(url).then(() => true)).then((ok) => { if (ok) nav('/compendium/books'); });
    }
  }
  function removeChapter() {
    if (current && window.confirm(`Delete the chapter ${current.title}?`)) {
      void save.run(() => del(`${url}/chapters/${current.id}`)).then(() => setSheet(null));
    }
  }
  const move = (d: number) => void save.run(() => patch(`${url}/chapters/${current!.id}`, { move: d }));

  return (
    <div className="space-y-4">
      <PageHeader title={b.title} subtitle="Only you can see this book."
        actions={<>
          <Link className="btn" to="/compendium/books">My books</Link>
          <button className="btn" onClick={() => setSheet('manage')}>Add or edit</button>
        </>} />
      <ErrorText>{save.error}</ErrorText>
      {b.library && (
        <p className="text-sm text-ink-soft">
          In your <Link className="underline" to="/compendium/creatures">Library</Link> from this book: {packContents(b.library.counts).replace(/\b1 (\w+?)s\b/g, "1 $1")}. Set Source to {b.library.name} to see only these. Players don’t see them.
        </p>
      )}
      {!b.chapters.length ? (
        <Section title="This book is empty">
          <p className="mb-3">Copy a chapter from your book and paste it here, or add a file.</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={() => setSheet('paste')}>Paste text</button>
            <FileButton label="Add a file" accept={ACCEPT} disabled={save.busy} onFile={(f) => save.run(() => addFile(f, b.id))} />
          </div>
        </Section>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-48 flex-1">
              <label className="label" htmlFor={searchId}>Search this book</label>
              <input id={searchId} type="search" className="field mt-1" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <button className="btn md:hidden" aria-haspopup="dialog" onClick={() => setSheet('contents')}>Contents</button>
          </div>
          {q.length > 1 ? (
            <Section title="Search results">
              <ErrorText>{hits.error}</ErrorText>
              {hits.data && !results.length && <p role="status">Nothing found.</p>}
              <ul className="divide-y divide-rule" aria-label="Search results">
                {results.map((h, i) => (
                  <li key={i}>
                    <button type="button" className="min-h-[44px] w-full py-2 text-left hover:bg-paper-2"
                      onClick={() => go(h.chapter_id, h.match, results.slice(0, i).filter((x) => x.chapter_id === h.chapter_id).length)}>
                      <strong className="block break-words">{h.title}</strong>
                      <span className="block break-words text-sm text-ink-soft">{h.before}<mark>{h.match}</mark>{h.after}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {hits.data?.more && <p className="mt-2 text-sm text-ink-soft">Showing the first {results.length}. Add a word to narrow it down.</p>}
            </Section>
          ) : (
            <div className="grid items-start gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
              <nav aria-label="Contents" className="card sticky top-4 hidden max-h-[80dvh] overflow-y-auto p-2 md:block">
                <Contents book={b} current={current?.id} onPick={(id) => go(id)} />
              </nav>
              <article className="card min-w-0 p-4 md:p-6">
                <h2 className="font-display mb-3 text-xl font-bold">{current?.title}</h2>
                <ErrorText>{chapter.error}</ErrorText>
                {shown ? <div ref={text} key={`${shown.id}-${find}-${nth}`} className="max-w-prose"><Markdown text={shown.body} /></div> : !chapter.error && <Loading />}
                <div className="mt-6 flex justify-between gap-2 border-t border-rule pt-3">{step(-1)}{step(1)}</div>
              </article>
            </div>
          )}
        </>
      )}
      <BottomSheet open={sheet === 'contents'} title="Contents" onClose={() => setSheet(null)}>
        <Contents book={b} current={current?.id} onPick={(id) => go(id)} />
      </BottomSheet>
      <BottomSheet open={sheet === 'manage'} title="Add or edit" onClose={() => setSheet(null)}>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={() => setSheet('paste')}>Paste text</button>
            <FileButton label="Add a file" accept={ACCEPT} disabled={save.busy}
              onFile={(f) => save.run(() => addFile(f, b.id)).then((r) => { if (r) setSheet(null); })} />
          </div>
          {current && (
            <div>
              <h3 className="mb-1 break-words font-semibold">Chapter: {current.title}</h3>
              <div className="flex flex-wrap gap-2">
                <button className="btn" disabled={!shown} onClick={() => setSheet('edit')}>Edit</button>
                <button className="btn" disabled={save.busy || at === 0} onClick={() => move(-1)}>Move up</button>
                <button className="btn" disabled={save.busy || at === b.chapters.length - 1} onClick={() => move(1)}>Move down</button>
                <button className="btn text-bad" disabled={save.busy} onClick={removeChapter}>Delete chapter</button>
              </div>
            </div>
          )}
          <div>
            <h3 className="mb-1 font-semibold">Whole book</h3>
            <div className="flex flex-wrap gap-2">
              <button className="btn" onClick={rename}>Rename</button>
              <button className="btn" onClick={() => void save.run(() => download(`${url}/download`, `book${FILE_TYPES.book}`))}><Icon name="download" size={18} /> Download book pack</button>
              <button className="btn text-bad" onClick={removeBook}>Delete book</button>
            </div>
          </div>
          <ErrorText>{save.error}</ErrorText>
        </div>
      </BottomSheet>
      {(sheet === 'paste' || (sheet === 'edit' && shown)) && (
        <ChapterSheet bookId={b.id} chapter={sheet === 'edit' ? shown : null} onClose={() => setSheet(null)}
          onSaved={(r) => { setSheet(null); if (sheet === 'paste') { const added = r.chapters[b.chapters.length]; if (added) go(added.id); } }} />
      )}
    </div>
  );
}
