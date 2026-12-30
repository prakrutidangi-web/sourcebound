import type { Member, Visibility } from './api.ts';
import { useSession } from './session.ts';
import { LoadError, Loading } from './ui.tsx';
import { useResource } from './useResource.ts';

export interface SharingChoice {
  visibility: Visibility;
  sharedWith: string[];
}

interface Props {
  workspacePath: string;
  value: SharingChoice;
  onChange: (value: SharingChoice) => void;
}

/** "Who can see this?" for both uploading and changing a document. */
export function SharingFields({ workspacePath, value, onChange }: Props) {
  const option = (visibility: Visibility, label: string) => (
    <label className="choice">
      <input
        type="radio"
        name="visibility"
        checked={value.visibility === visibility}
        onChange={() => onChange({ ...value, visibility })}
      />
      {label}
    </label>
  );
  return (
    <fieldset>
      <legend>Who can see it?</legend>
      {option('workspace', 'Everyone in this workspace')}
      {option('restricted', 'Only you and people you choose')}
      {value.visibility === 'restricted' && (
        <People
          workspacePath={workspacePath}
          chosen={value.sharedWith}
          onChange={(sharedWith) => onChange({ ...value, sharedWith })}
        />
      )}
    </fieldset>
  );
}

interface PeopleProps {
  workspacePath: string;
  chosen: string[];
  onChange: (ids: string[]) => void;
}

function People({ workspacePath, chosen, onChange }: PeopleProps) {
  const { user } = useSession();
  const [members, reload] = useResource<{ members: Member[] }>(`${workspacePath}/members`);
  if (members.state === 'loading') return <Loading label="Loading members…" />;
  if (members.state === 'error') return <LoadError error={members.error} onRetry={reload} />;

  const others = members.data.members.filter((member) => member.id !== user.id);
  if (others.length === 0) return <p className="hint">There is nobody else here yet.</p>;
  return (
    <div className="people" role="group" aria-label="People who can see it">
      {others.map((member) => (
        <label className="choice" key={member.id}>
          <input
            type="checkbox"
            checked={chosen.includes(member.id)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...chosen, member.id]
                  : chosen.filter((id) => id !== member.id),
              )
            }
          />
          {member.displayName} <span className="meta">{member.email}</span>
        </label>
      ))}
    </div>
  );
}
