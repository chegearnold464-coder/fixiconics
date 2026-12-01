//Find the account type options
const accountTypes=document.querySelectorAll(
    'input[name="accountType"]'

);
//Find the fundi-specific fields
const fundiFields = document.getElementById("fundiFields");
//Find the registration form
const registrationForm = document.getElementById("registrationForm");
//Find the message area 
const formMessage = document.getElementById("formMessage");
const setFormMessage = (message, isError) => {
    formMessage.textContent = message;
    formMessage.style.color = isError ? "red" : "#07966d";
};
//Show or hide additional fields based on account type
accountTypes.forEach(function(option){
    option.addEventListener("change",function(){
        if(this.value=="fundi"){
            fundiFields.hidden = false;
            document.getElementById("skill").required = true;
        } else {
            fundiFields.hidden = true;
            document.getElementById("skill").required = false;
        }
    });
});
//Handle form submission
registrationForm.addEventListener("submit", async function(event){
    //Prevent the browser from reloading the page
    event.preventDefault();
    const formData = new FormData(registrationForm);
    const password = formData.get("password");
    const confirmPassword = formData.get("confirmPassword");
    //Check whether the passwords match
    if(password !== confirmPassword) {
        setFormMessage("Your passwords do not match.", true);
        return;    
    }
//check whether a fundi has selected a skill
    const selectedAccount = formData.get("accountType");
    const payload = {
        fullName: formData.get("fullName"),
        phone: formData.get("phone"),
        email: formData.get("email"),
        accountType: selectedAccount,
        skill: formData.get("skill"),
        password
    };

    try {
        const response = await fetch("/api/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        const result = await response.json();
        if (response.status === 202 && result.verificationRequired && result.user) {
            sessionStorage.setItem("fixiconicsPendingVerification", JSON.stringify({
                email: result.user.email,
                deliveryWarning: result.deliveryWarning || ""
            }));
            window.location.href = "verify-account.html";
            return;
        }
        if (!response.ok) {
            setFormMessage(result.error || "Could not create your account.", true);
            return;
        }
        if (!result.user || typeof result.token !== "string") {
            setFormMessage("The server did not return valid account data.", true);
            return;
        }
        setFormMessage("Account created successfully! Opening your dashboard...",false);
        if (result.user.accountType !== "customer") {
            sessionStorage.removeItem("fixiconics.pendingSearch");
            sessionStorage.removeItem("fixiconics.pendingFundi");
        }
        sessionStorage.setItem("fixiconicsUser", JSON.stringify(result.user));
        sessionStorage.setItem("fixiconicsToken", result.token);
        setTimeout(()=>{
            if(result.user.accountType=="fundi"){
                window.location.href="fundi-dashboard.html";
            } else {
                window.location.href="customer-dashboard.html";
            }
        },1000);
    } catch (error) {
        console.error("Registration request failed:", error);
        setFormMessage("Could not reach the server. Make sure it is running and try again.", true);
    }
});
