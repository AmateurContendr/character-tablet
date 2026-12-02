import { PageHeader } from '@/ui/components/PageHeader';
import { useTheme } from '@/ui/theme';

export default function SettingsPage() {
  const [theme, setTheme] = useTheme();
  return (
    <div>
      <PageHeader title="Settings" />
      <section className="card p-4" aria-labelledby="theme-h">
        <h2 id="theme-h" className="font-display text-lg mb-2">Theme</h2>
        <div role="radiogroup" aria-label="Theme" className="flex gap-2">
          {(['parchment', 'candlelit'] as const).map((t) => (
            <button key={t} role="radio" aria-checked={theme === t} className={`btn ${theme === t ? 'btn-primary' : ''}`} onClick={() => setTheme(t)}>
              {t === 'parchment' ? 'Parchment' : 'Candlelit'}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
