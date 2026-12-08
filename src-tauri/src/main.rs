// Always use Windows GUI subsystem on Windows so no command prompt window pops up
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

fn main() {
    matrix_note_lib::run()
}
