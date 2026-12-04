import "./styles.css";

const path = window.location.pathname;

if (path === "/pay") {
    void import("./pay.js");
} else if (path === "/customer") {
    void import("./customer.js");
} else if (path === "/merchant") {
    void import("./main.js");
} else if (path === "/") {
    void import("./landing.js");
} else {
    window.location.replace("/");
}