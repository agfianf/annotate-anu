import { plural } from '@/lib/plural';
import { Button } from './ui/button';
import { Modal } from './ui/Modal';

interface SignOutDialogProps {
  /** Annotation changes that could not be stored. */
  edits: number;
  /** Verdicts of quality reviews that could not be stored. */
  verdicts: number;
  reason: string;
  onStay: () => void;
  onSignOut: () => void;
}

/** Signing out forgets what is not stored, so that the next person at this browser does not get it. */
export const SignOutDialog = ({ edits, verdicts, reason, onStay, onSignOut }: SignOutDialogProps) => (
  <Modal
    isOpen
    onClose={onStay}
    title="Sign out without saving?"
    maxWidth="md"
    footer={
      <>
        <Button data-autofocus variant="outline" onClick={onStay}>Stay signed in</Button>
        <Button variant="destructive" onClick={onSignOut}>Sign out without saving</Button>
      </>
    }
  >
    <p className="leading-relaxed text-gray-700 quiet:text-sm">
      <strong className="font-semibold text-gray-900">{[edits > 0 && plural(edits, 'annotation change'), verdicts > 0 && plural(verdicts, 'verdict')].filter(Boolean).join(' and ')}</strong> could not be saved and {edits + verdicts === 1 ? 'is' : 'are'} lost when you sign out. {reason}
    </p>
  </Modal>
);
