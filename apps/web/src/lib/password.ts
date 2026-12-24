/** The server's rules for a new password. */
export const passwordRules = [
  { id: 'length', label: '8 characters or more', check: (password: string) => password.length >= 8 },
  { id: 'uppercase', label: 'An uppercase letter', check: (password: string) => /[A-Z]/.test(password) },
  { id: 'lowercase', label: 'A lowercase letter', check: (password: string) => /[a-z]/.test(password) },
  { id: 'digit', label: 'A digit', check: (password: string) => /\d/.test(password) },
  {
    id: 'special',
    label: 'A special character',
    check: (password: string) => /[!@#$%^&*(),.?":{}|<>]/.test(password),
  },
];

export const isPasswordValid = (password: string): boolean => passwordRules.every((rule) => rule.check(password));
