package tv.flick.local;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.net.Inet4Address;
import java.net.InetAddress;

/** Only supplies a LAN address; the Go core owns the temporary input service. */
final class PhoneInputNetwork {
    private PhoneInputNetwork() { }

    static String address(Context context) {
        try {
            ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (manager == null) return "";
            String result = address(manager, manager.getActiveNetwork());
            if (!result.isEmpty()) return result;
            for (Network network : manager.getAllNetworks()) {
                result = address(manager, network);
                if (!result.isEmpty()) return result;
            }
        } catch (Exception ignored) { }
        return "";
    }

    private static String address(ConnectivityManager manager, Network network) {
        if (network == null) return "";
        NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
        if (capabilities == null || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ||
                !(capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                  capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return "";
        LinkProperties properties = manager.getLinkProperties(network);
        if (properties != null) for (LinkAddress link : properties.getLinkAddresses()) {
            InetAddress ip = link.getAddress();
            if (ip instanceof Inet4Address && (ip.isSiteLocalAddress() || ip.isLinkLocalAddress())) return ip.getHostAddress();
        }
        return "";
    }
}
