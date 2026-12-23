import React from 'react';
import { Loader2, MapPin } from 'lucide-react';
import { Contact } from '../../types';
import {
  deriveRealNameFromContact,
  resolveCountryFromPhone,
} from '../../utils/customerIdentity';

interface UserInfoIdentityCardProps {
  contact: Contact;
  ipLookupInput: string;
  lookingUpIdentity: boolean;
  identityLookupNote: string | null;
  onIpLookupInputChange: (val: string) => void;
  onLookupIdentity: () => void;
}

export const UserInfoIdentityCard: React.FC<UserInfoIdentityCardProps> = ({
  contact,
  ipLookupInput,
  lookingUpIdentity,
  identityLookupNote,
  onIpLookupInputChange,
  onLookupIdentity,
}) => {
  const phoneGeo = resolveCountryFromPhone(contact.phoneNumber);
  const realNameInfo = deriveRealNameFromContact(contact);
  const resolvedCountry = contact.country || phoneGeo?.country;
  const resolvedCode = contact.countryCode || phoneGeo?.countryCode;
  const resolvedFlag = contact.countryFlag || phoneGeo?.flag || '🌍';
  const locationSourceLabel =
    contact.locationSource === 'ip+phone'
      ? 'IP + Phone'
      : contact.locationSource === 'ip'
      ? 'IP Address'
      : phoneGeo || contact.locationSource === 'phone'
      ? 'Phone Number'
      : 'Not detected';

  return (
    <div className="p-3 rounded-xl border border-neutral-200/80 dark:border-[#242F3D] bg-neutral-50/70 dark:bg-[#0E1621]/70 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400 inline-flex items-center gap-1">
          <MapPin className="w-3 h-3 text-[#3390EC]" />
          Identity &amp; Location
        </span>
        <span className="text-[10px] font-semibold px-1.5 py-0.5 leading-none rounded bg-[#3390EC]/15 text-[#3390EC] dark:text-sky-300">
          {locationSourceLabel}
        </span>
      </div>

      <div>
        <div className="text-[10px] text-neutral-400">Real Name</div>
        <div className="font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5">
          {realNameInfo.realName}
        </div>
        <div className="text-[10px] text-neutral-500">{realNameInfo.source}</div>
      </div>

      <div>
        <div className="text-[10px] text-neutral-400">Country</div>
        <div className="font-semibold text-neutral-900 dark:text-neutral-100 mt-0.5 flex items-center gap-1.5">
          <span aria-hidden="true">{resolvedFlag}</span>
          <span>
            {resolvedCountry
              ? `${resolvedCountry}${resolvedCode ? ` (${resolvedCode})` : ''}`
              : 'Unknown'}
          </span>
        </div>
        {(contact.city || contact.region || contact.isp) && (
          <div className="text-[10px] text-neutral-500 mt-0.5 truncate">
            {[contact.city, contact.region, contact.isp].filter(Boolean).join(' · ')}
          </div>
        )}
      </div>

      <div className="pt-1 border-t border-neutral-200/70 dark:border-[#242F3D]">
        <label className="text-[10px] text-neutral-400 block mb-1">
          Customer IP Address Lookup
        </label>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={ipLookupInput}
            onChange={(e) => onIpLookupInputChange(e.target.value)}
            placeholder="e.g. 8.8.8.8"
            className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono rounded-lg border border-neutral-200 dark:border-[#242F3D] bg-white dark:bg-[#17212B] text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-[#3390EC]"
          />
          <button
            type="button"
            disabled={lookingUpIdentity}
            onClick={onLookupIdentity}
            className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-[#3390EC] hover:bg-[#2481dc] disabled:opacity-50 text-white inline-flex items-center gap-1 shrink-0"
          >
            {lookingUpIdentity ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Lookup'}
          </button>
        </div>
        {identityLookupNote && (
          <div className="text-[10px] text-neutral-500 dark:text-neutral-400 mt-1">
            {identityLookupNote}
          </div>
        )}
      </div>
    </div>
  );
};
