import { useMotion } from '@/lib/motion'
import { useI18n } from '@/hooks/use-i18n'

/** (Motion: on): the board's glides and flights, on or off. */
export function MotionSwitch() {
    const { t } = useI18n()
    const [on, setOn] = useMotion()
    return (
        <button type="button" className="ui-link" onClick={() => setOn(!on)}>
            {t.motion(on)}
        </button>
    )
}
