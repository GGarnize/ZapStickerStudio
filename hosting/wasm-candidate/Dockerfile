FROM emscripten/emsdk:3.1.40@sha256:c1e807a6e03ac5bd5b37bae2ace3c46c08579e2ddeb951037a3b8dac7067f2cc AS builder

ENV INSTALL_DIR=/opt/zss FFMPEG_ST=yes SOURCE_DATE_EPOCH=1796342400 \
    EM_CORES=6 LC_ALL=C.UTF-8 TZ=UTC
ENV CFLAGS="-I/opt/zss/include -O3 -msimd128" \
    CXXFLAGS="-I/opt/zss/include -O3 -msimd128" \
    LDFLAGS="-L/opt/zss/lib -I/opt/zss/include -O3 -msimd128" \
    EM_PKG_CONFIG_PATH="/opt/zss/lib/pkgconfig:/emsdk/upstream/emscripten/system/lib/pkgconfig" \
    PKG_CONFIG_PATH="/opt/zss/lib/pkgconfig:/emsdk/upstream/emscripten/system/lib/pkgconfig" \
    EM_TOOLCHAIN_FILE=/emsdk/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake \
    EMCC_LOCAL_PORTS=sdl2=/work/sdl
COPY inputs/ /inputs/
COPY INPUTS.sha256 build.sh /recipe/
RUN cd /inputs && sha256sum --strict -c /recipe/INPUTS.sha256 \
    && dpkg -i /inputs/deb/*.deb
RUN bash /recipe/build.sh libraries
RUN bash /recipe/build.sh webp
RUN bash /recipe/build.sh graphics
RUN bash /recipe/build.sh ffmpeg
RUN bash /recipe/build.sh link

FROM scratch AS export
COPY --from=builder /result/ /
