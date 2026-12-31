import {
  ApiError,
  ensureOnline,
  safeApiError,
  type ApiClient,
} from "@/shared/api";

import type {
  ICredentials,
  TAuthView,
  TCredentialAction,
  TCredentialResult,
} from "../model/types";
import {
  readAccess,
  readUser,
  RegistrationStorageError,
  type IAccess,
  type IAuthChannel,
} from "./auth-channel";
import type { IAuthCoordination, ISessionMarker } from "./auth-coordination";

const isSameSession = (left: IAccess, right: IAccess) =>
  left.user.id === right.user.id && left.sessionId === right.sessionId;

const isDefiniteRefusal = (error: ApiError) =>
  [400, 401, 403, 409, 413, 415, 429].includes(error.status) ||
  error.code === "DATABASE_UNAVAILABLE" ||
  error.code === "OFFLINE";

const isSessionRejected = (error: ApiError) =>
  error.status === 401 &&
  ["AUTH_REQUIRED", "INVALID_ACCESS", "SESSION_INVALID"].includes(error.code);

export class AuthSession {
  #access: IAccess | null = null;
  #scope = new AbortController();
  #generation = "";
  #refreshing: Promise<IAccess | null> | null = null;
  #profileCheck: { scope: AbortController; result: Promise<void> } | null =
    null;
  #hasActivated = false;
  #confirmedGeneration: string | null = null;
  #changing = false;
  #view: TAuthView = { status: "loading" };
  private readonly api: Pick<ApiClient, "me" | "logoutAll">;
  private readonly channel: IAuthChannel;
  private readonly coordination: IAuthCoordination;
  private readonly publish: (view: TAuthView) => void;

  constructor(
    api: Pick<ApiClient, "me" | "logoutAll">,
    channel: IAuthChannel,
    coordination: IAuthCoordination,
    publish: (view: TAuthView) => void,
  ) {
    this.api = api;
    this.channel = channel;
    this.coordination = coordination;
    this.publish = publish;
  }

  restore(): Promise<void> {
    if (this.#view.status !== "restore-required") return Promise.resolve();

    this.#confirmedGeneration = this.#generation;
    return this.reconcile();
  }

  watchLogout(): () => void {
    return (
      this.coordination.watchLogout?.((generation) => {
        let marker: ISessionMarker | undefined;
        try {
          marker = this.coordination.read();
        } catch {
          if (generation !== this.#generation) return;
        }
        if (marker) {
          if (marker.generation !== generation || !this.canRestore(marker))
            return;
          this.observe(marker);
        }
        if (this.#view.status === "logout-pending") return;

        this.clearAccess();
        this.showLogoutState(
          "logout-pending",
          marker?.allUnconfirmed === true,
          false,
        );
      }) ?? (() => {})
    );
  }

  async reconcile(verifyProfile = false, didRetry = false): Promise<void> {
    if (this.#changing) return;
    try {
      const marker = this.coordination.read();
      this.observe(marker);
      if (this.#view.status === "logout-pending") return;
      if (this.#access) {
        const check = this.#profileCheck;
        if (check?.scope === this.#scope) {
          await check.result;
        } else if (verifyProfile || this.#access.expiresAt <= Date.now()) {
          const scope = this.#scope;
          const result = this.checkProfile(scope);
          this.#profileCheck = { scope, result };
          try {
            await result;
          } finally {
            if (this.#profileCheck?.result === result)
              this.#profileCheck = null;
          }
        }
      } else if (this.canRestore(marker)) {
        if (
          marker.phase === "ready" &&
          !marker.generation &&
          !this.channel.hasPendingLogout
        ) {
          this.setView({ status: "guest" });
          return;
        }
        if (this.#view.status !== "loading")
          this.setView({ status: "loading" });
        await this.refresh();
      }
    } catch (error) {
      if (this.#view.status === "logout-pending") return;
      const failure = safeApiError(error);
      if (failure.code === "SESSION_CHANGED" && !didRetry) {
        await this.reconcile(false, true);
      } else {
        this.handleCheckFailure(failure);
      }
    }
  }

  async signIn(
    action: TCredentialAction,
    credentials: ICredentials,
  ): Promise<TCredentialResult> {
    if (this.#changing)
      return {
        status: "failure",
        error: new ApiError("SESSION_CHANGED"),
        registered: false,
      };

    this.#changing = true;
    this.clearAccess();
    let registered = false;
    try {
      await this.coordination.lock(async () => {
        const previous = this.coordination.read();
        if (
          previous.phase === "logout-pending" ||
          (previous.generation === this.#generation &&
            previous.phase !== "guest" &&
            this.#view.status === "logout-pending")
        )
          throw new ApiError("LOGOUT_PENDING");
        ensureOnline();

        const generation = crypto.randomUUID();
        if (
          previous.phase !== "guest" &&
          (previous.generation || previous.phase !== "ready")
        ) {
          // Finish the old device session before a new cookie or native secret can replace it.
          this.write({ generation, phase: "logout-pending" });
          await this.channel.logout();
        }

        this.write({ generation, phase: "signing-in" });
        let issued = false;
        try {
          const startedAt = Date.now();
          const response = await this.channel.issue(action, credentials);
          issued = true;
          registered = action === "register";
          let access = readAccess(response, startedAt);

          if (this.channel.verifyCookie) {
            try {
              const verified = await this.exchangeRefresh();
              if (!isSameSession(verified, access))
                throw new ApiError("COOKIES_BLOCKED");
              access = verified;
            } catch (error) {
              if (isSessionRejected(safeApiError(error)))
                throw new ApiError("COOKIES_BLOCKED");
              throw error;
            }
          }

          this.write({ generation, phase: "ready" });
          this.activate(access);
        } catch (error) {
          const failure = safeApiError(error);
          registered ||= error instanceof RegistrationStorageError;
          const phase =
            !issued && isDefiniteRefusal(failure) ? "guest" : "blocked";
          if (issued && failure.code === "STORAGE_ERROR") {
            try {
              await this.channel.logout();
            } catch {
              // The browser may still hold the cookie. The unfinished marker prevents restoration.
            }
          }
          this.write({ generation, phase });
          throw failure;
        }
      });
      return { status: "success" };
    } catch (error) {
      const failure = safeApiError(error);
      try {
        this.observe(this.coordination.read());
        if (this.#view.status === "active")
          this.setView({ status: "unavailable" });
      } catch {
        this.setView({ status: "unavailable" });
      }
      return { status: "failure", error: failure, registered };
    } finally {
      this.#changing = false;
    }
  }

  async logout(all: boolean): Promise<{ allUnconfirmed: boolean }> {
    if (this.#changing) return { allUnconfirmed: all };

    const generation = this.#generation;
    const access = this.#access;
    let allUnconfirmed =
      all ||
      (this.#view.status === "logout-pending" &&
        this.#view.allUnconfirmed === true);
    let isPendingStored = false;
    let didChangeAccount = false;
    this.#changing = true;
    this.clearAccess();
    this.showLogoutState("logout-pending", allUnconfirmed);
    try {
      await this.coordination.lock(async () => {
        const marker = this.coordination.read();
        if (marker.generation !== generation) {
          this.observe(marker);
          didChangeAccount = true;
          return;
        }

        const pending = {
          generation: crypto.randomUUID(),
          phase: "logout-pending",
        } as const;
        allUnconfirmed ||= marker.allUnconfirmed === true;
        isPendingStored =
          this.persistLogout({ ...pending, allUnconfirmed }) ||
          marker.phase === "logout-pending";
        if (!isPendingStored) this.coordination.notifyLogout?.(generation);

        if (all && access) {
          try {
            ensureOnline();
            await this.revokeAll(access);
            allUnconfirmed = false;
          } catch {
            // A retry can only revoke this device. Revoking all devices requires a fresh login.
          }
        }

        const guest = {
          generation: pending.generation,
          phase: "guest",
          allUnconfirmed,
        } as const;
        const isAllConfirmed = all && !allUnconfirmed;
        // A confirmed revocation must survive an interrupted cookie or vault cleanup.
        const isGuestStored = isAllConfirmed && this.persistLogout(guest);
        if (isAllConfirmed) this.showLogoutState("guest", false);

        try {
          await this.channel.logout();
        } catch (error) {
          if (!isAllConfirmed) throw error;
        }

        if (!isGuestStored) this.persistLogout(guest);
        if (!isAllConfirmed) this.showLogoutState("guest", allUnconfirmed);
      });
    } catch {
      this.showLogoutState("logout-pending", allUnconfirmed, isPendingStored);
    } finally {
      this.#changing = false;
    }
    if (didChangeAccount) await this.reconcile();
    return { allUnconfirmed };
  }

  private async checkProfile(scope: AbortController): Promise<void> {
    try {
      const user = await this.withAccess(async ({ token, user }, signal) => {
        const profile = readUser(await this.api.me(token, signal));
        if (profile.id !== user.id) throw new ApiError("BAD_RESPONSE");
        return profile;
      });
      this.assertCurrent(scope);
      if (this.#access) this.activate({ ...this.#access, user });
    } catch (error) {
      const failure = safeApiError(error);
      if (failure.code === "SESSION_CHANGED") throw failure;
      if (!scope.signal.aborted) this.handleCheckFailure(failure);
    }
  }

  withUserAccess<T>(
    ownerId: string,
    request: (token: string, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    return this.withAccess(({ user, token }, signal) => {
      if (user.id !== ownerId) throw new ApiError("SESSION_CHANGED");
      return request(token, signal);
    });
  }

  private async withAccess<T>(
    request: (access: IAccess, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (this.#changing) throw new ApiError("SESSION_CHANGED");
    const scope = this.#scope;
    const initial = this.#access;
    if (!initial) throw new ApiError("SESSION_CHANGED");
    this.assertCurrent(scope);

    let access = initial;
    let didRefresh = false;
    if (access.expiresAt <= Date.now()) {
      access = await this.freshAccess(scope, initial);
      didRefresh = true;
    }

    for (let attempt = 0; ; attempt += 1) {
      try {
        const result = await request(access, scope.signal);
        this.assertCurrent(scope);
        return result;
      } catch (error) {
        this.assertCurrent(scope);
        const failure = safeApiError(error);
        if (
          attempt === 0 &&
          !didRefresh &&
          failure.status === 401 &&
          failure.code === "ACCESS_EXPIRED"
        ) {
          access = await this.freshAccess(scope, access);
          continue;
        }
        if (isSessionRejected(failure)) await this.expire(scope, access);
        throw failure;
      }
    }
  }

  private async freshAccess(
    scope: AbortController,
    previous: IAccess,
  ): Promise<IAccess> {
    const current = this.#access;
    const access =
      current &&
      current.token !== previous.token &&
      current.expiresAt > Date.now()
        ? current
        : await this.refresh(previous);
    this.assertCurrent(scope);
    if (!access || !isSameSession(access, previous))
      throw new ApiError("SESSION_CHANGED");
    return access;
  }

  private refresh(previous?: IAccess): Promise<IAccess | null> {
    if (this.#refreshing) return this.#refreshing;

    const scope = this.#scope;
    const pending = this.coordination.lock(async () => {
      this.assertCurrent(scope);
      const marker = this.coordination.read();
      if (marker.phase === "refreshing" || marker.phase === "signing-in") {
        // Acquiring the lock with an unfinished exchange means its previous owner disappeared.
        this.write({ ...marker, phase: "blocked" });
        this.observe(this.coordination.read());
        return null;
      }
      if (marker.phase !== "ready") return null;
      // A ready marker can survive both a failed logout write and a failed revoke.
      if (
        !this.#hasActivated &&
        marker.generation !== this.#confirmedGeneration
      ) {
        const hasPendingLogout = await this.channel.hasPendingLogout?.();
        this.assertCurrent(scope);
        if (hasPendingLogout) {
          this.showLogoutState(
            "logout-pending",
            marker.allUnconfirmed === true,
          );
        } else {
          this.setView({
            status: marker.generation ? "restore-required" : "guest",
          });
        }
        return null;
      }

      ensureOnline();
      this.write({ ...marker, phase: "refreshing" });
      let access: IAccess;
      try {
        access = await this.exchangeRefresh();
        if (previous && !isSameSession(access, previous))
          throw new ApiError("SESSION_CHANGED");
      } catch (error) {
        const failure = safeApiError(error);
        if (failure.code === "LOGOUT_PENDING") {
          this.persistLogout({ ...marker, phase: "logout-pending" });
          if (!scope.signal.aborted) {
            this.clearAccess();
            this.showLogoutState(
              "logout-pending",
              marker.allUnconfirmed === true,
            );
          }
          return null;
        }
        const phase = isSessionRejected(failure)
          ? previous || marker.generation
            ? "expired"
            : "guest"
          : isDefiniteRefusal(failure)
            ? "ready"
            : "blocked";
        const next = { ...marker, phase } as const;
        this.write(next);
        if (!scope.signal.aborted) this.observe(next);
        if (phase === "ready") throw failure;
        return null;
      }
      const generation = marker.generation || crypto.randomUUID();
      this.write({ generation, phase: "ready" });
      if (!scope.signal.aborted) this.activate(access);
      return access;
    });
    this.#refreshing = pending.finally(() => {
      if (this.#refreshing === result) this.#refreshing = null;
    });
    const result = this.#refreshing;
    return result;
  }

  private async exchangeRefresh(): Promise<IAccess> {
    const startedAt = Date.now();
    return readAccess(await this.channel.refresh(), startedAt);
  }

  private async revokeAll(previous: IAccess): Promise<void> {
    let access = previous;
    const refresh = async () => {
      const next = await this.exchangeRefresh();
      if (!isSameSession(previous, next)) throw new ApiError("SESSION_CHANGED");
      return next;
    };
    const isExpired = previous.expiresAt <= Date.now();
    if (isExpired) access = await refresh();
    try {
      await this.api.logoutAll(access.token);
    } catch (error) {
      const failure = safeApiError(error);
      if (
        isExpired ||
        failure.status !== 401 ||
        failure.code !== "ACCESS_EXPIRED"
      )
        throw failure;
      await this.api.logoutAll((await refresh()).token);
    }
  }

  private async expire(scope: AbortController, access: IAccess): Promise<void> {
    await this.coordination.lock(() => {
      this.assertCurrent(scope);
      if (this.#access?.token !== access.token) return;
      const marker = this.coordination.read();
      this.write({ ...marker, phase: "expired" });
      this.observe(this.coordination.read());
    });
  }

  private assertCurrent(scope: AbortController): void {
    if (scope.signal.aborted) throw new ApiError("SESSION_CHANGED");

    this.observe(this.coordination.read());
    if (scope.signal.aborted) throw new ApiError("SESSION_CHANGED");
  }

  private canRestore(marker: ISessionMarker): boolean {
    return (
      marker.phase === "ready" ||
      marker.phase === "refreshing" ||
      marker.phase === "signing-in"
    );
  }

  private observe(marker: ISessionMarker): void {
    if (marker.generation !== this.#generation) {
      this.#generation = marker.generation;
      this.#confirmedGeneration = null;
      this.clearAccess();
      this.setView({ status: "loading" });
    }
    switch (marker.phase) {
      case "guest":
      case "logout-pending":
        this.clearAccess();
        this.showLogoutState(marker.phase, marker.allUnconfirmed === true);
        break;
      case "expired":
      case "blocked":
        this.clearAccess();
        this.setView({ status: marker.phase });
    }
  }

  private write(marker: ISessionMarker): void {
    this.coordination.write(marker);
    this.#generation = marker.generation;
  }

  private persistLogout(marker: ISessionMarker): boolean {
    try {
      this.write(marker);
      return true;
    } catch (error) {
      if (safeApiError(error).code !== "STORAGE_ERROR") throw error;
      // The server can still revoke the session when local storage is full.
      return false;
    }
  }

  private clearAccess(): void {
    this.#scope.abort();
    this.#scope = new AbortController();
    this.#access = null;
    this.#refreshing = null;
  }

  private activate(access: IAccess): void {
    this.#hasActivated = true;
    this.#access = access;
    this.setView({ status: "active", user: access.user });
  }

  private setView(view: TAuthView): void {
    this.#view = view;
    this.publish(view);
  }

  private showLogoutState(
    status: "guest" | "logout-pending",
    allUnconfirmed: boolean,
    isPendingStored = true,
  ): void {
    const outcome = allUnconfirmed ? { allUnconfirmed: true as const } : {};
    if (status === "logout-pending" && !isPendingStored) {
      this.setView({ status, ...outcome, isStored: false });
    } else {
      this.setView({ status, ...outcome });
    }
  }

  private handleCheckFailure(error: ApiError): void {
    if (isSessionRejected(error) || error.code === "SESSION_CHANGED") return;
    if (error.code === "PERMISSION_DENIED") return;
    if (error.code === "STORAGE_ERROR") this.clearAccess();
    this.setView({ status: "unavailable" });
  }
}
