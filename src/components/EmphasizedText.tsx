/** Match literal phrases so formatting never changes the underlying study text. */
export function EmphasizedText({ text, phrases = [] }: { text: string; phrases?: string[] }) {
  if (!phrases.length) return <>{text}</>;
  const patterns = phrases.filter(Boolean).sort((a, b) => b.length - a.length)
    .map(phrase => phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!patterns.length) return <>{text}</>;
  return <>{text.split(new RegExp(`(${patterns.join('|')})`, 'g')).map((part, index) =>
    index % 2 ? <strong key={index}>{part}</strong> : part)}</>;
}
