export const convertFqnToDisplayFormat = fqn => {
  if (typeof fqn !== 'string' || !fqn) return fqn;

  // Only the mainnet root suffix is optional in a displayed identity name.
  // Keep every other parent and consistently end the name with @.
  const name = fqn.replace(/@$/, '').replace(/\.VRSC$/i, '');
  return `${name}@`;
};

// Lets a long VerusID name wrap after a dot instead of inside a name part.
// Display only: the inserted zero-width spaces must not reach copied text.
export const withNameBreaks = name =>
  typeof name === 'string' ? name.replace(/\./g, '.\u200B') : name;

const NAME_PART_MAX = 16;

// Shortens each dot-separated part longer than 16 characters to its first 8,
// an ellipsis and its last 7 (16 characters in all). Dots and the trailing @
// stay. Display only: keep the real name for labels and copying.
export const shortenNameParts = name =>
  typeof name !== 'string'
    ? name
    : name
        .split('.')
        .map(part =>
          part.length > NAME_PART_MAX
            ? `${part.slice(0, 8)}…${part.slice(-7)}`
            : part,
        )
        .join('.');
