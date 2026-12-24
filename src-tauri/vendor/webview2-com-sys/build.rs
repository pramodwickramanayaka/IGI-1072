// IGI 1072: the loader DLL is embedded in the EXE (see src/loader.rs), so nothing has to be linked here.
fn main() {
    println!("cargo:rerun-if-changed=x64/WebView2Loader.dll");
    println!("cargo:rustc-link-lib=advapi32");
}
