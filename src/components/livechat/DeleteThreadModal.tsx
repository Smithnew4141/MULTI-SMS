import React from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { Contact } from '../../types';

interface DeleteThreadModalProps {
  contact: Contact;
  deleteContact: boolean;
  deleting: boolean;
  onToggleDeleteContact: (checked: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export const DeleteThreadModal: React.FC<DeleteThreadModalProps> = ({
  contact,
  deleteContact,
  deleting,
  onToggleDeleteContact,
  onCancel,
  onConfirm,
}) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => !deleting && onCancel()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-neutral-200 dark:border-[#242F3D] bg-white dark:bg-[#17212B] p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
            <Trash2 className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
              Delete Chat
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Remove conversation messages for <strong>{contact.name}</strong>?
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
          <input
            type="checkbox"
            checked={deleteContact}
            onChange={(e) => onToggleDeleteContact(e.target.checked)}
            className="rounded border-neutral-300 dark:border-neutral-600"
          />
          <span>Also remove contact from Live Chat list</span>
        </label>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-[#242F3D]">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#242F3D]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white inline-flex items-center gap-1.5"
          >
            {deleting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            <span>{deleting ? 'Deleting...' : 'Delete'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
