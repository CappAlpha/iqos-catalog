interface INormalizedUsername {
    readonly username: string;
    readonly usernameKey: string;
}

export function normalizeUsername(input: string): INormalizedUsername | null {
    const username = input.trim();
    if (!/^[A-Za-z0-9_.-]{3,32}$/u.test(username)) return null;

    return { username, usernameKey: username.toLowerCase() };
}
