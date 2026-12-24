import { useState, type ReactNode } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/button';

interface ConfirmationModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** When it returns a promise, the dialog stays open and busy until that settles. */
    onConfirm: () => void | Promise<unknown>;
    title: string;
    message: ReactNode;
    confirmText?: string;
    cancelText?: string;
    isDangerous?: boolean;
}

export default function ConfirmationModal({
    isOpen,
    onClose,
    onConfirm,
    title,
    message,
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    isDangerous = false,
}: ConfirmationModalProps) {
    const [isPending, setIsPending] = useState(false);

    const handleConfirm = async () => {
        setIsPending(true);
        try {
            await onConfirm();
        } finally {
            setIsPending(false);
            onClose();
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={title}
            maxWidth="md"
            blocking={isPending}
            footer={
                <>
                    <Button variant="ghost" onClick={onClose} disabled={isPending}>
                        {cancelText}
                    </Button>
                    <Button
                        data-autofocus
                        variant={isDangerous ? 'destructive' : 'default'}
                        onClick={handleConfirm}
                        isLoading={isPending}
                    >
                        {confirmText}
                    </Button>
                </>
            }
        >
            <div className="leading-relaxed text-gray-700">{message}</div>
        </Modal>
    );
}
