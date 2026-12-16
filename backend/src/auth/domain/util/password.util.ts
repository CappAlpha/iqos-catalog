const MIN_PASSWORD_LENGTH = 15;
const MAX_PASSWORD_LENGTH = 128;

export function isPasswordLengthAllowed(password: string): boolean {
    if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH * 2) return false;
    if (!password.isWellFormed()) return false;

    const length = Array.from(password).length;
    return length >= MIN_PASSWORD_LENGTH && length <= MAX_PASSWORD_LENGTH;
}
