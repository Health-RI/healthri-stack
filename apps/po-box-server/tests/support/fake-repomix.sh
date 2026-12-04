#!/bin/sh
# A stand-in for Repomix in the tests, run by `sh` where the real one runs under Node (see the
# `repomix` module). The server calls it as `<script> . --config <file> --quiet` from inside the
# unpacked repository, so `$3` is the configuration file Repomix would read, whose output path
# this finds. Instead of parsing source it writes one file listing the names in the folder it was
# started in, which shows that the archive was unpacked and that the run happened inside it.
out=$(sed -n 's/.*"filePath":"\([^"]*\)".*/\1/p' "$3")
printf '{"files":{"src/seen.py":"# saw: %s"}}' "$(ls | tr '\n' ' ')" > "$out"
