import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Gauge, Globe, Scale, Volume2, VolumeX, X } from 'lucide-react'
import { setLanguage } from '../i18n/index.js'

const LANG_OPTIONS = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'pa', label: 'ਪੰਜਾਬੀ' },
]

export function PreferencesModal({ open, onClose }) {
  const { t, i18n } = useTranslation()
  const [unit, setUnit] = useState(() => {
    try {
      return localStorage.getItem('sunehri_unit') === 'q' ? 'q' : 't'
    } catch {
      return 't'
    }
  })
  const [soundOn, setSoundOn] = useState(() => {
    try {
      return localStorage.getItem('sunehri_sound_alerts') !== 'false'
    } catch {
      return true
    }
  })
  const [speechRate, setSpeechRate] = useState(() => {
    try {
      return localStorage.getItem('sunehri_speech_rate') === '0.85' ? '0.85' : '1.0'
    } catch {
      return '1.0'
    }
  })

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const handleUnitChange = (nextUnit) => {
    setUnit(nextUnit)
    try {
      localStorage.setItem('sunehri_unit', nextUnit)
      window.dispatchEvent(new Event('sunehri:prefs-changed'))
    } catch {
      // ignore storage errors
    }
  }

  const handleSoundChange = (nextVal) => {
    setSoundOn(nextVal)
    try {
      localStorage.setItem('sunehri_sound_alerts', nextVal ? 'true' : 'false')
      window.dispatchEvent(new Event('sunehri:prefs-changed'))
    } catch {
      // ignore storage errors
    }
  }

  const handleSpeedChange = (nextRate) => {
    setSpeechRate(nextRate)
    try {
      localStorage.setItem('sunehri_speech_rate', nextRate)
      window.dispatchEvent(new Event('sunehri:prefs-changed'))
    } catch {
      // ignore storage errors
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prefs-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#D4CBB3] bg-[#FCF9F1] text-[#12301F] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="sunehri-dark-surface px-5 py-4 flex items-start justify-between gap-3 border-b border-[#D4CBB3]"
          style={{ backgroundColor: '#12301F', color: '#FFFFFF' }}
        >
          <div>
            <h2 id="prefs-modal-title" className="text-sm font-bold text-white">
              {t('prefs.title')}
            </h2>
            <p className="sunehri-dark-muted mt-0.5 text-[11px] text-[#D1E7DD]">{t('prefs.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('prefs.close')}
            style={{ color: '#FFFFFF' }}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-white hover:bg-white/10 shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-5 text-xs">
          {/* 1. Language Selector */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-[#12301F]">
              <Globe className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
              <span>{t('prefs.languageLabel')}</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {LANG_OPTIONS.map((opt) => {
                const active = i18n.language === opt.code
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setLanguage(opt.code)}
                    style={
                      active
                        ? { backgroundColor: '#12301F', color: '#FFFFFF', borderColor: '#D99A00' }
                        : { backgroundColor: '#FFFFFF', color: '#12301F', borderColor: '#D4CBB3' }
                    }
                    className="py-2 px-3 rounded-xl border font-semibold transition-colors hover:border-[#D99A00]"
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 2. Residue Weight Unit */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-[#12301F]">
              <Scale className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
              <span>{t('prefs.unitsLabel')}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 't', label: t('prefs.unitTonnes') },
                { id: 'q', label: t('prefs.unitQuintals') },
              ].map((u) => {
                const active = unit === u.id
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => handleUnitChange(u.id)}
                    style={
                      active
                        ? { backgroundColor: '#12301F', color: '#FFFFFF', borderColor: '#D99A00' }
                        : { backgroundColor: '#FFFFFF', color: '#12301F', borderColor: '#D4CBB3' }
                    }
                    className="py-2 px-3 rounded-xl border font-semibold transition-colors hover:border-[#D99A00]"
                  >
                    {u.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 3. Voice / Chime Alerts */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-[#12301F]">
              {soundOn ? (
                <Volume2 className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
              ) : (
                <VolumeX className="h-4 w-4 text-[#6E5840]" aria-hidden="true" />
              )}
              <span>{t('prefs.soundLabel')}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { val: true, label: t('prefs.soundOn') },
                { val: false, label: t('prefs.soundOff') },
              ].map((s) => {
                const active = soundOn === s.val
                return (
                  <button
                    key={String(s.val)}
                    type="button"
                    onClick={() => handleSoundChange(s.val)}
                    style={
                      active
                        ? { backgroundColor: '#12301F', color: '#FFFFFF', borderColor: '#D99A00' }
                        : { backgroundColor: '#FFFFFF', color: '#12301F', borderColor: '#D4CBB3' }
                    }
                    className="py-2 px-3 rounded-xl border font-semibold transition-colors hover:border-[#D99A00]"
                  >
                    {s.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 4. Speech Speed */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-[#12301F]">
              <Gauge className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
              <span>{t('prefs.speechSpeedLabel')}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: '1.0', label: t('prefs.speedNormal') },
                { id: '0.85', label: t('prefs.speedSlow') },
              ].map((sp) => {
                const active = speechRate === sp.id
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => handleSpeedChange(sp.id)}
                    style={
                      active
                        ? { backgroundColor: '#12301F', color: '#FFFFFF', borderColor: '#D99A00' }
                        : { backgroundColor: '#FFFFFF', color: '#12301F', borderColor: '#D4CBB3' }
                    }
                    className="py-2 px-3 rounded-xl border font-semibold transition-colors hover:border-[#D99A00]"
                  >
                    {sp.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              style={{ backgroundColor: '#12301F', color: '#FFFFFF', borderColor: '#D99A00' }}
              className="px-5 py-2 rounded-full border font-semibold text-xs hover:brightness-110 transition-all"
            >
              {t('prefs.close')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
