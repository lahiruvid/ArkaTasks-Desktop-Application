fn main() {
    // Listing the commands makes Tauri refuse every one that a capability does not allow.
    let commands = tauri_build::AppManifest::new().commands(&[
        "kb_settings_get",
        "kb_account_save",
        "kb_account_remove",
        "kb_connect",
        "kb_sync",
        "kb_saved",
        "kb_list_received",
        "heartbeat",
        "connection_get",
        "connection_save",
        "connection_set_supabase",
        "app_info",
        "app_restart",
        "report_problem",
        "replay_settings",
        "replay_started",
        "send_replay",
        "save_files",
        "open_saved",
        "start_sign_in",
        "open_sign_in",
        "take_auth_callback",
        "finish_sign_in",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("tauri-build failed");
    println!("cargo:rerun-if-env-changed=SENTRY_DSN");
    println!("cargo:rerun-if-env-changed=KROSSBOOKING_HOTEL_ID");
}
