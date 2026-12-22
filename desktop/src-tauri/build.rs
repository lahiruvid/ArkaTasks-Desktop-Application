fn main() {
    // Listing the commands makes Tauri refuse every one that a capability does not allow.
    let commands = tauri_build::AppManifest::new().commands(&[
        "kb_save_password",
        "kb_delete_password",
        "kb_test_login",
        "kb_sync_all",
        "kb_sync_account",
        "heartbeat",
        "connection_get",
        "connection_save",
        "connection_set_supabase",
        "app_info",
        "app_restart",
        "report_ui_error",
        "open_sign_in",
        "take_auth_callback",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("tauri-build failed");
    println!("cargo:rerun-if-env-changed=SENTRY_DSN");
}
