import { buildApp } from "#src/app";
import { EnvironmentConfigError } from "#src/config/env.config";
import { DatabaseSchemaError } from "#src/shared/database/index";

try {
    const { app, config } = await buildApp();

    try {
        await app.listen({ host: config.host, port: config.port });
    } catch (error) {
        app.log.error(
            { code: error instanceof Error && "code" in error ? error.code : undefined },
            "Server failed to listen",
        );
        await app.close();
        throw error;
    }

    let isClosing = false;
    const stop = () => {
        if (isClosing) return;
        isClosing = true;

        void app.close().catch(() => {
            app.log.error("Server shutdown failed");
            process.exitCode = 1;
        });
    };

    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    if (process.platform === "win32") process.on("SIGBREAK", stop);
} catch (error) {
    const hasSafeDetails = error instanceof EnvironmentConfigError || error instanceof DatabaseSchemaError;
    console.error(hasSafeDetails ? error.message : "Server startup failed");
    process.exitCode = 1;
}
