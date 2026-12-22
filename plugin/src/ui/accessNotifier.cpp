#include "accessNotifier.h"

#include <cstring>
#include <format>
#include <iterator>
#include <utility>
#include <vector>

#include "access/accessControl.h"
#include "aimpHelper.h"
#include "IUnknownImpl.h"
#include "optionsControls.h"
#include "trayIconPng.h"

class AccessNotifier::ClickEvents : public IUnknownImpl<IAIMPUIChangeEvents>
{
public:
	explicit ClickEvents(std::function<void()> handler) : FHandler(std::move(handler)) {}

	BOOL isOurRIID(REFIID riid) override { return EqualGUID(riid, IID_IAIMPUIChangeEvents); }
	void WINAPI OnChanged(IUnknown *) override
	{
		if (FHandler)
			FHandler();
	}
	// The player keeps the object with the notifications it showed, which may be clicked after the plugin stopped.
	void Disarm() { FHandler = nullptr; }

private:
	std::function<void()> FHandler;
};

namespace
{
	// The picture of the icon, from the PNG the build takes in.
	IAIMPImage *IconImage(IAIMPCore *core)
	{
		IAIMPImageContainer *container = nullptr;
		if (Failed(core->CreateObject(IID_IAIMPImageContainer, reinterpret_cast<void **>(&container))) || !container)
			return nullptr;
		IAIMPImage *image = nullptr;
		if (Succeeded(container->SetDataSize(static_cast<DWORD>(std::size(TrayIconPng)))) && container->GetData())
		{
			std::memcpy(container->GetData(), TrayIconPng, std::size(TrayIconPng));
			if (Failed(container->CreateImage(&image)))
				image = nullptr;
		}
		container->Release();
		return image;
	}
}

AccessNotifier::AccessNotifier(IAIMPCore *core, AccessControl &access, std::function<void()> open)
	: FCore(core), FAccess(access)
{
	FClicks = new ClickEvents(std::move(open));
	FClicks->AddRef();
}

AccessNotifier::~AccessNotifier()
{
	Stop();
	FClicks->Release();
}

void AccessNotifier::Stop()
{
	FStopped = true;
	FClicks->Disarm();
	if (!FIcon)
		return;
	FIcon->SetValueAsInt32(AIMPUI_TRAYICON_PROPID_VISIBLE, 0);
	FIcon->Release();
	FIcon = nullptr;
}

// Made when it is first needed: most players never have a request waiting.
bool AccessNotifier::HasIcon()
{
	if (FIcon || FNoIcon)
		return FIcon != nullptr;
	FNoIcon = true;
	IAIMPServiceUI *svc = AcquireService<IAIMPServiceUI>(FCore, IID_IAIMPServiceUI);
	if (!svc)
		return false;
	IAIMPUITrayIcon *icon = nullptr;
	const bool made = Succeeded(svc->CreateObject(nullptr, FClicks, IID_IAIMPUITrayIcon, reinterpret_cast<void **>(&icon))) && icon;
	svc->Release();
	if (!made)
		return false;
	if (IAIMPImage *image = IconImage(FCore))
	{
		icon->SetValueAsObject(AIMPUI_TRAYICON_PROPID_ICON, image);
		image->Release();
	}
	optionsUi::SetString(FCore, icon, AIMPUI_TRAYICON_PROPID_HINT,
						 Localize(FCore, "AIMPRemoteControlMessages\\AccessRequestsHint", "Remote Control: devices are waiting to be allowed"));
	FIcon = icon;
	FNoIcon = false;
	return true;
}

void AccessNotifier::Notify(const AccessRequest &request)
{
	IAIMPString *title = StringToIAIMPString(FCore, Localize(FCore, "AIMPRemoteControlMessages\\AccessRequestTitle", "Request for access"));
	const std::string text =
		request.Host.empty()
			? std::vformat(Localize(FCore, "AIMPRemoteControlMessages\\AccessRequest", "{0} ({1}) asks for access to the player"),
						   std::make_format_args(request.Name, request.Address))
			: std::vformat(Localize(FCore, "AIMPRemoteControlMessages\\AccessRequestVia",
									"{0} ({1}, through {2}) asks for access to the player"),
						   std::make_format_args(request.Name, request.Address, request.Host));
	IAIMPString *message = StringToIAIMPString(FCore, text);
	if (title && message)
		FIcon->Notify(title, message, AIMPUI_TRAYICON_NOTIFY_FLAGS_INFO, FClicks);
	if (message)
		message->Release();
	if (title)
		title->Release();
}

void AccessNotifier::Update()
{
	if (FStopped)
		return;
	std::vector<AccessRequest> requests = FAccess.Requests();
	// An allowed one waits for its device, not for the owner.
	std::erase_if(requests, [](const AccessRequest &request)
				  { return request.Allowed; });
	std::vector<AccessRequest> fresh;
	std::set<std::string> seen;
	for (const AccessRequest &request : requests)
	{
		seen.insert(request.Id);
		if (!FSeen.contains(request.Id))
			fresh.push_back(request);
	}
	FSeen = std::move(seen);

	const bool waiting = !requests.empty() && FAccess.Rules().NotifyRequests;
	if (!waiting)
	{
		if (FIcon)
			FIcon->SetValueAsInt32(AIMPUI_TRAYICON_PROPID_VISIBLE, 0);
		return;
	}
	if (!HasIcon())
		return;
	FIcon->SetValueAsInt32(AIMPUI_TRAYICON_PROPID_VISIBLE, 1);
	for (const AccessRequest &request : fresh)
		Notify(request);
}
