#include <cstdint>
#include <QRect>

extern "C" {
struct CoffeeRect {
    std::int32_t x, y, width, height;
};
bool coffee_kwin_sender(std::uint32_t uid, std::uint32_t pid, bool software, bool locked);
bool coffee_kwin_window(std::uint32_t requested, std::int64_t actual, bool client, bool deleted,
                        bool minimized, bool shown, bool desktop, bool activity);
bool coffee_kwin_surface(bool mapped, bool above, bool below, bool normal_transform);
bool coffee_kwin_geometry(CoffeeRect frame, CoffeeRect area, std::int32_t width, std::int32_t height,
                          bool shared_memory, bool whole_source);
bool coffee_kwin_png_length(std::int64_t bytes);
}

static CoffeeRect coffee_rect(const QRect &rect) {
    return {rect.x(), rect.y(), rect.width(), rect.height()};
}
