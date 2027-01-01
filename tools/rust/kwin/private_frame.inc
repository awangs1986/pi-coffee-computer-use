    Q_SCRIPTABLE quint32 CoffeeRustPolicyVersion()
    {
        return 1;
    }

    Q_SCRIPTABLE QString CoffeeWindowPng(const QString &uuid, quint32 pid)
    {
        if (!calledFromDBus() || !KWin::effects) return "unavailable";
        const auto sender = message().service();
        auto *bus = connection().interface();
        if (!bus) return "unavailable";
        const auto uid = bus->serviceUid(sender);
        const auto senderPid = bus->servicePid(sender);
        if (!uid.isValid() || !senderPid.isValid()
            || !coffee_kwin_sender(uid.value(), senderPid.value(), !KWin::effects->isOpenGLCompositing(),
                                   KWin::effects->isScreenLocked())) return "untrusted";

        auto *target = windowFor(uuid);
        if (!target || !coffee_kwin_window(pid, target->pid(), target->isClient(), target->isDeleted(),
                target->isMinimized(), target->isShown(), target->isOnCurrentDesktop(),
                target->isOnCurrentActivity())) return "gone";
        auto *surface = target->surface();
        if (!surface || !coffee_kwin_surface(surface->isMapped(), !surface->above().isEmpty(),
                !surface->below().isEmpty(),
                surface->bufferTransform().kind() == KWin::OutputTransform::Normal)) return "composite";
        auto *buffer = surface->buffer();
        if (!buffer) return "unsupported";
        const auto size = buffer->size();
        const auto frame = target->frameGeometry().toRect();
        const auto area = target->bufferGeometry().toRect();
        if (!coffee_kwin_geometry(coffee_rect(frame), coffee_rect(area), size.width(), size.height(),
                buffer->shmAttributes() != nullptr, surface->bufferSourceBox() == QRectF(QPointF(), size))
            || bus->servicePid(sender).value() != senderPid.value()) return "geometry";

        const KWin::GraphicsBufferView view(buffer);
        if (view.isNull() || !view.image() || view.image()->size() != size) return "unavailable";
        QImage copy(frame.size(), QImage::Format_ARGB32_Premultiplied);
        if (copy.isNull()) return "unavailable";
        copy.fill(Qt::transparent);
        {
            QPainter painter(&copy);
            painter.drawImage(area.topLeft() - frame.topLeft(), *view.image());
        }
        QBuffer png;
        if (!png.open(QIODevice::WriteOnly) || !copy.save(&png, "PNG")
            || !coffee_kwin_png_length(png.size())) return "unavailable";
        return QString::fromLatin1(png.data().toBase64());
    }
