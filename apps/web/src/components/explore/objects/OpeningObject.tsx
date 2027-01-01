import { useEffect } from 'react';
import toast from 'react-hot-toast';

interface OpeningObjectProps {
  error: Error | null;
  /** The server answered, and the image is not there any more. */
  isMissing: boolean;
  onClose: () => void;
}

/** Until the image of an object is known. Far away from the server that takes long enough to wonder whether the click counted. */
export function OpeningObject({ error, isMissing, onClose }: OpeningObjectProps) {
  const isOver = !!error || isMissing;
  useEffect(() => {
    if (!isOver) return;
    toast.error(isMissing ? 'The image of this object is not in the project any more' : 'The image of this object could not be loaded');
    onClose();
  }, [isOver, isMissing, onClose]);
  return (
    <div role="status" aria-label="Opening the image" className="fixed inset-0 z-50 grid place-items-center bg-black/30">
      <span className="size-8 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none" />
    </div>
  );
}
