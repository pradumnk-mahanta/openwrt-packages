import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from urllib.parse import quote


def download_asset(package, arch, path):
    asset = package["assets"][arch]
    name = package["name"]
    tag = quote(package["version"], safe="")
    filename = quote(asset["file"], safe="")
    url = f'{package["repo"]}/releases/download/{tag}/{filename}'
    print(f"Fetching {name} ({arch}) from {url}", flush=True)
    subprocess.run(
        ["curl", "--fail", "--silent", "--show-error", "--location",
         "--retry", "3", "--connect-timeout", "20", "--max-time", "120",
         "--output", str(path), url],
        check=True,
    )
    with path.open("rb") as archive:
        if hashlib.file_digest(archive, "sha256").hexdigest() != asset["sha256"]:
            raise ValueError(f"SHA-256 mismatch for {url}")
    return url


def run_mkpkg(apk, root, archive, info_options, setup):
    """Build an APK package with 0:0 file ownership via root or an Alpine container."""
    is_root = hasattr(os, "geteuid") and os.geteuid() == 0
    work = root.parent.resolve()
    if not is_root and setup is not None:
        staged_setup = work / setup.name
        shutil.copyfile(setup, staged_setup)
        setup_arg = f"/work/{staged_setup.name}"
    else:
        setup_arg = str(setup) if setup is not None else None

    scripts = []
    if setup_arg is not None:
        scripts = ["--script", f"post-install:{setup_arg}", "--script", f"post-upgrade:{setup_arg}"]

    if is_root:
        for entry in [root, *root.rglob("*")]:
            os.chown(entry, 0, 0, follow_symlinks=False)
        subprocess.run(
            [str(apk), "mkpkg", "--files", str(root), "--output", str(archive), *scripts, *info_options],
            check=True,
        )
        return

    # Run mkpkg as root in Alpine because apk.static ignores LD_PRELOAD/fakeroot on non-root hosts.
    subprocess.run(
        [
            "docker", "run", "--rm",
            "--mount", f"type=bind,source={work},target=/work",
            "--mount", f"type=bind,source={apk.resolve()},target=/usr/local/bin/apk,readonly",
            "alpine:3.23",
            "sh", "-ec",
            'cp -a /work/root /tmp/root && chown -R 0:0 /tmp/root && '
            'out="$1"; uid="$2"; gid="$3"; shift 3; '
            '/usr/local/bin/apk mkpkg --files /tmp/root --output /tmp/out.apk "$@" && '
            'cp /tmp/out.apk "/work/$out" && chown "$uid:$gid" "/work/$out"',
            "sh", archive.name, str(os.getuid()), str(os.getgid()),
            *scripts, *info_options,
        ],
        check=True,
    )


def build_package_from_tree(apk, package, spec, arch, work_dir, binary=None):
    name = package["name"]
    version = f'{package["version"]}-r{spec["revision"]}'
    root = work_dir / "root"
    packages = Path(__file__).resolve().parent.parent / "packages"
    source_dir = packages / name
    if source_dir.is_dir():
        shutil.copytree(source_dir, root)
    else:
        root.mkdir(parents=True, exist_ok=True)

    extra_executables = []
    if binary is not None:
        executable = root / spec["path"]
        executable.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(binary, executable)
        extra_executables.append(executable)

    for entry in [root, *root.rglob("*")]:
        if not entry.is_symlink():
            entry.chmod(0o755 if entry.is_dir() else 0o644)
    for pattern in ("etc/init.d/*", "etc/uci-defaults/*", "usr/libexec/*"):
        for script in root.glob(pattern):
            if script.is_file() and not script.is_symlink():
                script.chmod(0o755)
    for executable in extra_executables:
        executable.chmod(0o755)

    archive = work_dir / f"{name}-{version}.apk"
    setup = packages / f"{name}.post-install"
    url = spec.get("url") or package.get("url") or package.get("repo") or ""
    info_options = [
        "--info", f"name:{name}",
        "--info", f"version:{version}",
        "--info", f"arch:{arch}",
        "--info", f"description:{spec['description']}",
    ]
    if url:
        info_options.extend(["--info", f"url:{url}"])
    if spec.get("depends"):
        info_options.extend(["--info", f"depends:{spec['depends']}"])
    run_mkpkg(apk, root, archive, info_options, setup if setup.is_file() else None)
    return archive


def build_binary_package(apk, package, arch, binary):
    return build_package_from_tree(apk, package, package["binary"], arch, binary.parent, binary=binary)


def build_local_package(apk, package, arch, work_dir):
    return build_package_from_tree(apk, package, package["local"], arch, work_dir)


def package_filename(apk, name, arch, path, url):

    metadata = subprocess.check_output(
        [apk, "adbdump", "--format", "json", "--allow-untrusted", str(path)],
        text=True,
    )
    info = json.loads(metadata)["info"]
    if info["name"] != name or info["arch"] != arch:
        raise ValueError(f"{url} has package {info['name']} ({info['arch']}), expected {name} ({arch})")
    version = info["version"]
    if not re.fullmatch(r"[A-Za-z0-9._+~-]+", version):
        raise ValueError(f"Invalid APK version {version!r} in {url}")

    # APK looks up archives using the name and version from index metadata.
    return f"{name}-{version}.apk"


def sync(config, apk, output):
    for package in config["packages"]:
        if "local" in package:
            spec = package["local"]
            arch = spec.get("arch", "noarch")
            directories = [output / target_arch for target_arch in config["architectures"]]
            with tempfile.TemporaryDirectory() as work:
                archive = build_local_package(apk, package, arch, Path(work))
                for directory in directories:
                    directory.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(archive, directory / archive.name)
            continue

        destinations = {}
        for target_arch in config["architectures"]:
            arch = target_arch if target_arch in package["assets"] else "noarch"
            if arch not in package["assets"]:
                print(f"Skipping {package['name']} for {target_arch}: no matching release asset", flush=True)
                continue
            destination = output / target_arch
            destinations.setdefault(arch, []).append(destination)
        if not destinations:
            raise ValueError(f"{package['name']} has no APK for any configured architecture")

        for arch, directories in destinations.items():
            with tempfile.TemporaryDirectory() as work:
                source = Path(work) / "release"
                url = download_asset(package, arch, source)
                if "binary" in package:
                    source = build_binary_package(apk, package, arch, source)
                    filename = source.name
                else:
                    filename = package_filename(apk, package["name"], arch, source, url)
                for directory in directories:
                    directory.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(source, directory / filename)


def main():
    parser = argparse.ArgumentParser(description="Prepare APKs from pinned release assets")
    parser.add_argument("config", type=Path)
    parser.add_argument("apk", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()

    try:
        sync(json.loads(args.config.read_text(encoding="utf-8")), args.apk.resolve(), args.output)
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release sync failed: {error}\n")


if __name__ == "__main__":
    main()
