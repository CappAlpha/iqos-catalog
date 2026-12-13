import { App } from "@capacitor/app";
import { FileTransfer } from "@capacitor/file-transfer";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { FileOpener } from "@capawesome-team/capacitor-file-opener";

import { GITHUB_RELEASES_API } from "@/shared/config";
import { customToastTemplate } from "@/shared/lib/customToastTemplate";

const VERSION_REGEX = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/;
const UPDATE_CHECK_TIMEOUT = 10_000;

interface IGitHubAsset {
  name: string;
  browser_download_url: string;
}

interface IGitHubRelease {
  tag_name: string;
  assets: IGitHubAsset[];
}

let isDownloadInProgress = false;
let updateCheckPromise: Promise<void> | undefined;

const isGitHubAsset = (value: unknown): value is IGitHubAsset =>
  typeof value === "object" &&
  value !== null &&
  "name" in value &&
  typeof value.name === "string" &&
  "browser_download_url" in value &&
  typeof value.browser_download_url === "string";

const isGitHubRelease = (value: unknown): value is IGitHubRelease =>
  typeof value === "object" &&
  value !== null &&
  "tag_name" in value &&
  typeof value.tag_name === "string" &&
  "assets" in value &&
  Array.isArray(value.assets) &&
  value.assets.every(isGitHubAsset);

const parseVersion = (version: string): [number, number, number] | null => {
  const match = VERSION_REGEX.exec(version);
  return match
    ? [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)]
    : null;
};

const isNewerVersion = (
  remoteVersion: string,
  currentVersion: string,
): boolean => {
  const remote = parseVersion(remoteVersion);
  const current = parseVersion(currentVersion);

  if (!remote || !current) return false;

  for (let index = 0; index < remote.length; index += 1) {
    if (remote[index] !== current[index]) {
      return remote[index] > current[index];
    }
  }
  return false;
};

const downloadAndOpenInstaller = async (
  downloadUrl: string,
  version: string,
): Promise<void> => {
  if (isDownloadInProgress) return;

  try {
    isDownloadInProgress = true;

    customToastTemplate({
      title: "Скачивание обновления...",
      type: "info",
      description: "Пожалуйста, подождите. Установщик откроется автоматически.",
      duration: 15_000,
      position: "bottom-right",
    });

    const fileName = `update-${version}.apk`;
    const { uri: cacheUri } = await Filesystem.getUri({
      directory: Directory.Cache,
      path: fileName,
    });

    const downloadResult = await FileTransfer.downloadFile({
      url: downloadUrl,
      path: cacheUri,
    });

    if (!downloadResult?.path) return;

    await FileOpener.openFile({
      path: downloadResult.path,
      mimeType: "application/vnd.android.package-archive",
    });
  } catch (error) {
    console.error("Ошибка при установке APK:", error);
    customToastTemplate({
      title: "Ошибка обновления",
      type: "error",
      description: "Не удалось скачать файл. Попробуйте позже.",
      duration: 5_000,
      position: "bottom-right",
    });
  } finally {
    isDownloadInProgress = false;
  }
};

const clearCachedUpdates = async (): Promise<void> => {
  try {
    const cacheResult = await Filesystem.readdir({
      path: "",
      directory: Directory.Cache,
    });

    for (const file of cacheResult.files) {
      const fileName = typeof file === "string" ? file : file.name;
      if (fileName?.startsWith("update-") && fileName.endsWith(".apk")) {
        await Filesystem.deleteFile({
          path: fileName,
          directory: Directory.Cache,
        });
      }
    }
  } catch {
    // The update check continues if cache cleanup fails.
  }
};

const runUpdateCheck = async (): Promise<void> => {
  await clearCachedUpdates();

  try {
    const appInfo = await App.getInfo();
    const response = await fetch(GITHUB_RELEASES_API, {
      signal: AbortSignal.timeout(UPDATE_CHECK_TIMEOUT),
    });

    if (!response.ok) return;

    const release: unknown = await response.json();
    if (!isGitHubRelease(release) || !release.tag_name) return;

    const remoteVersion = release.tag_name.replace(/^v/, "");
    if (!isNewerVersion(remoteVersion, appInfo.version)) return;

    const apkAsset = release.assets.find((asset) =>
      asset.name.endsWith(".apk"),
    );
    const downloadUrl = apkAsset?.browser_download_url;
    if (!downloadUrl) return;

    customToastTemplate({
      title: `Доступна версия v${remoteVersion}`,
      type: "info",
      description: "Нажмите кнопку для установки обновления.",
      buttonLabel: "Обновить",
      action: () => {
        void downloadAndOpenInstaller(downloadUrl, remoteVersion);
      },
      duration: 60_000,
      position: "bottom-right",
    });
  } catch (error) {
    console.error("Ошибка проверки обновлений:", error);
  }
};

export const checkApkUpdate = (): Promise<void> => {
  updateCheckPromise ??= runUpdateCheck();
  return updateCheckPromise;
};
