import argparse
import json
from pathlib import Path
import re
import subprocess


REPO_ROOT = Path(__file__).resolve().parent.parent
INPUT_PATHS = (
    "feed.json",
    "packages",
    "scripts/sync-releases.py",
    "scripts/sign-feed.sh",
    ".github/workflows/update-feed.yml",
)


def run_git(*args, check=True):
    return subprocess.run(
        ["git", "-C", str(REPO_ROOT), *args],
        check=check,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL if not check else None,
        text=True,
    )


def commit_exists(rev):
    return run_git("cat-file", "-e", f"{rev}^{{commit}}", check=False).returncode == 0


def is_ancestor(ancestor, descendant):
    return run_git("merge-base", "--is-ancestor", ancestor, descendant, check=False).returncode == 0


def missing_feed_reason(config, feed_dir):
    """Return a reason string if any expected feed index, key, or package APK is missing."""
    if not (feed_dir / "keys" / "openwrt-packages-pm.pem").is_file():
        return f"missing {feed_dir / 'keys' / 'openwrt-packages-pm.pem'}"

    for arch in config["architectures"]:
        arch_dir = feed_dir / arch
        if not (arch_dir / "packages.adb").is_file():
            return f"missing {arch_dir / 'packages.adb'}"

        apk_names = [path.name for path in arch_dir.glob("*.apk") if path.is_file()]
        for package in config["packages"]:
            name = package["name"]
            if "assets" in package and arch not in package["assets"] and "noarch" not in package["assets"]:
                continue
            if "binary" in package or "local" in package:
                spec = package.get("binary") or package["local"]
                expected = f"{name}-{package['version']}-r{spec['revision']}.apk"
                if expected not in apk_names:
                    return f"missing {expected} in {arch_dir}"
            else:
                pattern = re.compile(rf"{re.escape(name)}-[0-9][A-Za-z0-9._+~-]*[.]apk")
                if not any(pattern.fullmatch(apk) for apk in apk_names):
                    return f"missing {name} APK in {arch_dir}"
    return None


def git_change_reason(before, sha, feed_dir):
    """Return a reason string if feed inputs changed since the last feed publish."""
    zero = "0" * 40
    if before and sha and before != zero and commit_exists(before) and commit_exists(sha) and is_ancestor(before, sha):
        changed = run_git("diff", "--name-only", before, sha, "--", *INPUT_PATHS).stdout.strip()
        if changed:
            files = ", ".join(changed.splitlines())
            return f"feed inputs changed in {before[:7]}..{sha[:7]}: {files}"
        return None

    last_src = run_git("log", "-n", "1", "--format=%H", "--", *INPUT_PATHS).stdout.strip()
    if not last_src:
        return None
    try:
        feed_rel = feed_dir.resolve().relative_to(REPO_ROOT).as_posix()
    except ValueError:
        feed_rel = str(feed_dir)
    last_feed = run_git("log", "-n", "1", "--format=%H", "--", feed_rel).stdout.strip()
    if not last_feed or not is_ancestor(last_src, last_feed):
        return f"feed inputs ({last_src[:7]}) are not yet published in {feed_rel}/"
    return None


def main():
    parser = argparse.ArgumentParser(description="Check whether the published feed needs regeneration")
    parser.add_argument("config", type=Path)
    parser.add_argument("feed_dir", type=Path)
    parser.add_argument("--before", default="")
    parser.add_argument("--sha", default="")
    parser.add_argument("--github-output", type=Path, default=None)
    args = parser.parse_args()

    try:
        config = json.loads(args.config.read_text(encoding="utf-8"))
        reason = missing_feed_reason(config, args.feed_dir) or git_change_reason(
            args.before, args.sha, args.feed_dir
        )
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Feed sync check failed: {error}\n")

    if reason:
        print(f"Publish needed: {reason}")
        if args.github_output is not None:
            with args.github_output.open("a", encoding="utf-8") as output:
                output.write("publish=true\n")
    else:
        print("Feed is up to date.")


if __name__ == "__main__":
    main()
