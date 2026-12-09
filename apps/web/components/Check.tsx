export function Check({ ok, label, hint }: { ok: boolean; label: string; hint?: string }) {
  return (
    <li className="flex items-start gap-3">
      <span className={`tag ${ok ? "bg-green text-white" : "bg-red-soft"}`}>{ok ? "OK" : "TODO"}</span>
      <span>
        <span className="font-bold">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
    </li>
  );
}
