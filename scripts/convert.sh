#!/usr/bin/env bash
# Convert any video into an MP4 that every recent Samsung (Tizen) TV plays natively:
#   video: H.264 (copied as-is when it already is H.264/HEVC, else re-encoded)
#   audio: AAC stereo (DTS, TrueHD, FLAC etc. are re-encoded; Samsung TVs do not play DTS)
#   subs:  text subtitles become mov_text; image subtitles (PGS) are dropped
#   +faststart so playback begins before the whole file downloads
#
# Usage: scripts/convert.sh input.mkv [output.mp4]
# Needs ffmpeg and ffprobe (macOS: brew install ffmpeg, Windows: winget install ffmpeg).
set -euo pipefail

in="${1:?usage: convert.sh input [output.mp4]}"
out="${2:-${in%.*}.tv.mp4}"

vcodec=$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of csv=p=0 "$in" || true)
case "$vcodec" in
  h264)
    video_args=(-c:v copy) ;;
  hevc)
    video_args=(-c:v copy -tag:v hvc1) ;;   # hvc1 tag lets more players recognise HEVC in MP4
  *)
    echo "Video is '$vcodec', re-encoding to H.264 (slow; CRF 20 keeps quality high)" >&2
    video_args=(-c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p) ;;
esac

acodec=$(ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$in" || true)
case "$acodec" in
  aac) audio_args=(-c:a copy) ;;
  "")  audio_args=() ;;
  *)   audio_args=(-c:a aac -b:a 192k -ac 2) ;;
esac

# Keep text subtitle tracks only.
sub_args=()
while IFS=, read -r idx codec; do
  case "$codec" in
    subrip|ass|ssa|mov_text|webvtt) sub_args+=(-map "0:$idx") ;;
  esac
done < <(ffprobe -v error -select_streams s -show_entries stream=index,codec_name -of csv=p=0 "$in" || true)
if [ ${#sub_args[@]} -gt 0 ]; then sub_args+=(-c:s mov_text); fi

ffmpeg -hide_banner -y -i "$in" \
  -map 0:v:0 -map "0:a:0?" "${sub_args[@]}" \
  "${video_args[@]}" "${audio_args[@]}" \
  -movflags +faststart \
  "$out"

echo "Wrote $out"
