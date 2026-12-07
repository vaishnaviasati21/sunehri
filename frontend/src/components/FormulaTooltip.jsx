import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'

export function FormulaTooltip({ title, formula, inputs = [], sourceTag = null }) {
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const wrapRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false)
        setPinned(false)
      }
    }
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false)
        setPinned(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex items-center align-middle"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => {
        if (!pinned) setOpen(false)
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          const next = !pinned
          setPinned(next)
          setOpen(next)
        }}
        aria-label={title}
        title={title}
        className="inline-flex items-center gap-0.5 rounded-full border border-[#D4CBB3] bg-[#F5F2E8] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#12301F] hover:border-[#D99A00] hover:bg-[#FDF4DC] transition-colors"
      >
        <span className="italic font-serif">f</span>
        <span className="text-[9px]">x</span>
      </button>

      {open && (
        <div
          role="tooltip"
          onClick={(e) => e.stopPropagation()}
          className="absolute left-0 top-full mt-1.5 z-50 w-72 sm:w-80 rounded-xl border border-[#D4CBB3] shadow-2xl overflow-hidden text-left"
        >
          <div
            className="sunehri-dark-surface px-3 py-2 flex items-center justify-between gap-2"
            style={{ backgroundColor: '#12301F', color: '#FFFFFF' }}
          >
            <span className="sunehri-keep-white text-[11px] font-bold text-white truncate">{title}</span>
            {pinned && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  setPinned(false)
                }}
                aria-label="Close formula"
                style={{ color: '#FFFFFF' }}
                className="sunehri-keep-white h-5 w-5 rounded flex items-center justify-center text-white hover:bg-white/10 shrink-0"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            className="p-3 space-y-2 text-[11px]"
            style={{ backgroundColor: '#F5F2E8', color: '#12301F' }}
          >
            <pre className="whitespace-pre-wrap break-words rounded-lg border border-[#D4CBB3] bg-white px-2.5 py-2 font-mono text-[10px] leading-relaxed text-[#12301F]">
              {formula}
            </pre>

            {inputs.length > 0 && (
              <div className="space-y-1">
                {inputs.map((item) => (
                  <div key={item.label} className="flex items-center justify-between gap-2 tabular-nums">
                    <span className="text-[#45564A]">{item.label}</span>
                    <span className="font-bold text-[#12301F]">{item.value}</span>
                  </div>
                ))}
              </div>
            )}

            {sourceTag && (
              <div className="pt-1 border-t border-[#D4CBB3] text-[10px] font-semibold text-[#15803D]">
                {sourceTag}
              </div>
            )}
          </div>
        </div>
      )}
    </span>
  )
}
