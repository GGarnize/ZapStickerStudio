#!/usr/bin/env bash
set -euo pipefail

mkdir -p /work /result
cd /work
upstream=/work/recipe
# Keep the host resource bound, even where an upstream invocation uses bare -j.
mkdir -p /work/host-bin
printf '#!/bin/sh\nexec /usr/bin/make "$@" -j6\n' > /work/host-bin/make
chmod +x /work/host-bin/make
export PATH="/work/host-bin:$PATH"
export CMAKE_BUILD_PARALLEL_LEVEL=6

build_library() (
  local name=$1
  local recipe=${2:-$name}
  cd "/work/$name"
  bash "$upstream/build/$recipe.sh"
)

case "$1" in
libraries)
  for name in recipe x264 x265 libvpx lame ogg theora opus vorbis zlib libwebp freetype fribidi harfbuzz libass zimg ffmpeg sdl; do
    mkdir "$name"
    tar -xzf "/inputs/$name.tar.gz" -C "$name" --strip-components=1
  done
  for name in x264 x265 libvpx lame ogg theora opus vorbis; do
    build_library "$name"
  done
  (
    cd /work/zlib
    emcmake cmake -S . -B build -DCMAKE_INSTALL_PREFIX="$INSTALL_DIR" \
      -DZLIB_BUILD_SHARED=OFF -DZLIB_BUILD_TESTING=OFF
    cmake --build build --target install
  )
  ;;

webp)
  cd /work/libwebp
  emcmake cmake -S . -B build -DCMAKE_INSTALL_PREFIX="$INSTALL_DIR" \
    -DBUILD_SHARED_LIBS=OFF -DWEBP_USE_THREAD=OFF -DWEBP_ENABLE_SIMD=OFF \
    -DWEBP_BUILD_ANIM_UTILS=OFF -DWEBP_BUILD_CWEBP=OFF -DWEBP_BUILD_DWEBP=OFF \
    -DWEBP_BUILD_GIF2WEBP=OFF -DWEBP_BUILD_IMG2WEBP=OFF -DWEBP_BUILD_VWEBP=OFF \
    -DWEBP_BUILD_WEBPINFO=OFF -DWEBP_BUILD_WEBPMUX=OFF -DWEBP_BUILD_EXTRAS=OFF
  cmake --build build --target install
  ;;

graphics)
(
  cd /work/freetype
  # The build uses FreeType core and excludes optional nonessential host SDK probes.
  emcmake cmake -S . -B build -DCMAKE_INSTALL_PREFIX="$INSTALL_DIR" \
    -DBUILD_SHARED_LIBS=OFF -DFT_DISABLE_HARFBUZZ=ON -DFT_DISABLE_BZIP2=ON \
    -DFT_DISABLE_PNG=ON -DFT_DISABLE_BROTLI=ON
  cmake --build build --target install
)
build_library fribidi
(
  cd /work/harfbuzz
  emcmake cmake -S . -B build -DCMAKE_INSTALL_PREFIX="$INSTALL_DIR" -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_SHARED_LIBS=OFF -DHB_BUILD_UTILS=OFF -DHB_BUILD_TESTS=OFF \
    -DHB_BUILD_SUBSET=OFF -DHB_BUILD_RASTER=OFF -DHB_BUILD_VECTOR=OFF -DHB_BUILD_GPU=OFF
  cmake --build build --target install
)
build_library libass
build_library zimg

for archive in x264 x265 vpx mp3lame ogg theora vorbis vorbisenc vorbisfile opus z webpmux webp sharpyuv freetype fribidi harfbuzz ass zimg; do
  test -s "$INSTALL_DIR/lib/lib$archive.a"
done
  ;;

ffmpeg)
cd /work/ffmpeg
em++ --version > /result/toolchain.txt
node --version >> /result/toolchain.txt
cmake --version >> /result/toolchain.txt
dpkg-query -W >> /result/toolchain.txt
mkdir -p /result/esm /result/umd
bash "$upstream/build/ffmpeg.sh" \
  --enable-gpl --enable-libx264 --enable-libx265 --enable-libvpx --enable-libmp3lame \
  --enable-libtheora --enable-libvorbis --enable-libopus --enable-zlib --enable-libwebp \
  --enable-libfreetype --enable-libfribidi --enable-libass --enable-libzimg
cp ffbuild/config.mak config.h /result/
  ;;

link)
cd /work/ffmpeg
mkdir -p src
cp -a "$upstream/src/bind" "$upstream/src/fftools" src/
libraries=(-lx264 -lx265 -lvpx -lmp3lame -logg -ltheora -lvorbis -lvorbisenc -lvorbisfile
  -lopus -lz -lwebpmux -lwebp -lsharpyuv -lfreetype -lfribidi -lharfbuzz -lass -lzimg)
bash "$upstream/build/ffmpeg-wasm.sh" "${libraries[@]}" -sEXPORT_ES6 -o /result/esm/ffmpeg-core.js
bash "$upstream/build/ffmpeg-wasm.sh" "${libraries[@]}" -o /result/umd/ffmpeg-core.js
cd /result
sha256sum esm/* umd/* > SHA256SUMS
  ;;
*) exit 2 ;;
esac
