/** Password rules for a new password: at least 8 characters, one capital letter, one number, one special character. */
export interface PasswordRule {
  id: 'length' | 'capital' | 'number' | 'special';
  label: string;
  met: boolean;
}

export function checkPassword(password: string): PasswordRule[] {
  return [
    { id: 'length', label: 'At least 8 characters', met: password.length >= 8 },
    { id: 'capital', label: 'One capital letter', met: /[A-Z]/.test(password) },
    { id: 'number', label: 'One number', met: /[0-9]/.test(password) },
    { id: 'special', label: 'One special character', met: /[^A-Za-z0-9]/.test(password) },
  ];
}

export function passwordOk(password: string): boolean {
  return checkPassword(password).every((r) => r.met);
}
