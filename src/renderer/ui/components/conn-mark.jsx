import { cn } from '@/lib/utils';
import mark from '../../../shared/conn-mark.webp?url';

/* Conn's bot, the 3D one (src/shared/conn-mark.js says where it comes from). */
export function ConnMark({ className }) {
  return <img src={mark} alt="" draggable={false} data-slot="conn-mark" className={cn('object-contain', className)} />;
}
